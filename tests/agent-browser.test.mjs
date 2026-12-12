import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import http from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { build } from "esbuild";

const execFileAsync = promisify(execFile);
const tempDir = await mkdtemp(path.join(tmpdir(), "remu-ab-test-"));

async function importTs(relPath, platform = "node") {
  const out = path.join(tempDir, `${relPath.replace(/[/.]/g, "_")}.mjs`);
  await build({
    entryPoints: [path.resolve(relPath)],
    outfile: out,
    format: "esm",
    platform,
    target: "node20",
    bundle: true,
  });
  return import(pathToFileURL(out).href);
}

const wsMod = await importTs("src/backend/ws-lite.ts", "node");
const cdpMod = await importTs("src/backend/cdp-browser.ts", "node");
const bridgeMod = await importTs("src/backend/mcp-bridge.ts", "node");
const settingsMod = await importTs("src/shared/settings.ts", "neutral");

test.after(async () => {
  await rm(tempDir, { recursive: true, force: true });
});

test("ws-lite client and server exchange text, small binary, and >200KB binary frames cleanly", async () => {
  const receivedServer = [];
  const server = http.createServer();
  server.on("upgrade", (req, socket, head) => {
    const ws = wsMod.upgradeWebSocket(req, socket, head);
    ws.on("message", (data, isBinary) => {
      receivedServer.push({ data, isBinary });
      ws.send(data);
    });
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();

  try {
    const client = await wsMod.connectWebSocket(`ws://127.0.0.1:${port}/ws`);
    const echoed = [];
    client.on("message", (data, isBinary) => echoed.push({ data, isBinary }));

    client.send("hello-remu-browser");
    const bigBuf = Buffer.alloc(210 * 1024, 0xab);
    bigBuf.writeUInt32BE(0xdeadbeef, 0);
    client.send(bigBuf);

    await new Promise((resolve, reject) => {
      const deadline = Date.now() + 5000;
      const timer = setInterval(() => {
        if (echoed.length >= 2) {
          clearInterval(timer);
          resolve();
        } else if (Date.now() > deadline) {
          clearInterval(timer);
          reject(new Error(`Timed out waiting for WS echoes (got ${echoed.length})`));
        }
      }, 20);
    });

    assert.equal(echoed[0].isBinary, false);
    assert.equal(echoed[0].data, "hello-remu-browser");
    assert.equal(echoed[1].isBinary, true);
    assert.equal(echoed[1].data.byteLength, bigBuf.byteLength);
    assert.equal(echoed[1].data.readUInt32BE(0), 0xdeadbeef);

    client.close();
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("settings normalization sanitizes all Agent Browser fields", () => {
  const defaults = settingsMod.normalizeSettings({});
  assert.equal(defaults.enableAgentBrowser, true);
  assert.equal(defaults.browserDownloadDir, "");
  assert.equal(defaults.browserConfirmDownloads, false);
  assert.equal(defaults.browserProfile, "default");
  assert.equal(defaults.browserCdpPort, 9333);
  assert.equal(defaults.browserExecutablePath, "");

  const custom = settingsMod.normalizeSettings({
    enableAgentBrowser: false,
    browserDownloadDir: "  /Users/me/MyDownloads  ",
    browserConfirmDownloads: true,
    browserProfile: "  Work Account!! ",
    browserCdpPort: 9444,
    browserExecutablePath: " /Applications/Google Chrome.app ",
  });
  assert.equal(custom.enableAgentBrowser, false);
  assert.equal(custom.browserDownloadDir, "/Users/me/MyDownloads");
  assert.equal(custom.browserConfirmDownloads, true);
  assert.equal(custom.browserProfile, "work-account");
  assert.equal(custom.browserCdpPort, 9444);
  assert.equal(custom.browserExecutablePath, "/Applications/Google Chrome.app");

  // Invalid port falls back to default 9333
  const invalidPort = settingsMod.normalizeSettings({ browserCdpPort: 80 });
  assert.equal(invalidPort.browserCdpPort, 9333);
});

test("pure browser helpers sanitize profile IDs, filenames, AX snapshots, and MCP snippets", () => {
  assert.equal(cdpMod.sanitizeProfileId("My Work Profile!!"), "my-work-profile");
  assert.equal(cdpMod.sanitizeProfileId("   "), "default");

  assert.equal(cdpMod.sanitizeDownloadFilename("../../evil/report.pdf"), "report.pdf");
  assert.equal(cdpMod.sanitizeDownloadFilename('a:b*c?"d.txt'), "a_b_c_d.txt");

  const snap = cdpMod.formatAccessibilitySnapshot([
    { nodeId: "1", role: { value: "RootWebArea" }, name: { value: "Demo" }, childIds: ["2", "3"] },
    {
      nodeId: "2",
      role: { value: "textbox" },
      name: { value: "Username" },
      value: { value: "alice" },
      backendDOMNodeId: 101,
    },
    {
      nodeId: "3",
      role: { value: "button" },
      name: { value: "Sign In" },
      backendDOMNodeId: 102,
    },
  ]);
  assert.equal(snap.refMap.get("e1"), 101);
  assert.equal(snap.refMap.get("e2"), 102);
  assert.match(snap.text, /\[@e1\] textbox "Username"/);
  assert.match(snap.text, /\[@e2\] button "Sign In"/);

  const snippets = bridgeMod.buildMcpConfigSnippets({
    cdpUrl: "http://127.0.0.1:9333",
    mcpHttpUrl: "http://127.0.0.1:9334/mcp",
    mcpStdioScript: "/tmp/remu-browser-mcp.mjs",
    cliScript: "/tmp/remu-browser-cli.mjs",
  });
  assert.match(snippets.codexToml, /remu-browser/);
  assert.match(snippets.claudeJson, /remu-browser-mcp\.mjs/);
  assert.match(snippets.playwrightMcpJson, /--cdp-endpoint/);
  assert.match(snippets.chromeDevtoolsMcpJson, /--browserUrl/);
});

test(
  "End-to-end real Chrome CDP + Streamable HTTP MCP + persistent Cookies + JS Dialogs + Downloads + WS Stream + CLI",
  { timeout: 60_000 },
  async (t) => {
    const chromePath = cdpMod.findChromeExecutable();
    if (!chromePath) {
      t.skip("No local Chrome/Edge/Brave binary installed on this host");
      return;
    }

    // 1. Local test HTTP fixture server
    const fixtureServer = http.createServer((req, res) => {
      const url = new URL(req.url || "/", "http://127.0.0.1");
      if (url.pathname === "/set-cookie") {
        res.writeHead(302, {
          "Set-Cookie": "remu_session=secret_token_42; Path=/; Max-Age=86400",
          Location: "/",
        });
        res.end();
        return;
      }
      if (url.pathname === "/download") {
        res.writeHead(200, {
          "Content-Type": "text/plain; charset=utf-8",
          "Content-Disposition": 'attachment; filename="quarterly-report.txt"',
        });
        res.end("Revenue: $42M\n");
        return;
      }
      if (url.pathname === "/tab2") {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(`<!doctype html><html><head><title>Second Tab</title></head><body><h1>Tab Two</h1></body></html>`);
        return;
      }
      if (url.pathname === "/confirm-on-load") {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(`<!doctype html><body><script>document.body.textContent = confirm("Continue?") ? "Accepted" : "Declined"</script>`);
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!doctype html>
<html>
  <head><title>reMU Agent Browser Fixture</title></head>
  <body>
    <h1>Fixture App</h1>
    <label for="user-input">Project Name</label>
    <input id="user-input" aria-label="Project Name" type="text" value="" />
    <button id="apply-btn" type="button" onclick="document.getElementById('out').textContent='Applied:' + document.getElementById('user-input').value">Apply</button>
    <button id="confirm-btn" type="button" onclick="document.getElementById('out').textContent='Confirmed:' + String(confirm('Deploy now?'))">Ask Confirm</button>
    <a id="dl-link" href="/download">Download Report</a>
    <div id="out">Idle</div>
  </body>
</html>`);
    });
    await new Promise((resolve) => fixtureServer.listen(0, "127.0.0.1", resolve));
    const fixturePort = fixtureServer.address().port;
    const baseUrl = `http://127.0.0.1:${fixturePort}`;

    const browserBaseDir = await mkdtemp(path.join(tempDir, "remu-browser-data-"));
    const downloadDir = await mkdtemp(path.join(tempDir, "remu-browser-dl-"));
    const cdpPort = 19400 + Math.floor(Math.random() * 400);

    const browser = new cdpMod.CdpBrowserManager({
      baseDir: browserBaseDir,
      downloadDir,
      cdpPort,
      executablePath: chromePath,
    });
    const bridge = new bridgeMod.AgentBrowserBridgeServer(browser, browserBaseDir);

    const mcpCall = async (method, params = {}, id = 1) => {
      const resp = await fetch(bridge.getMcpUrl(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
      });
      assert.equal(resp.status, 200);
      return await resp.json();
    };

    try {
      await bridge.ensureStarted();

      // A. MCP initialize + tools/list
      const initRes = await mcpCall("initialize", { protocolVersion: "2025-03-26" }, 1);
      assert.equal(initRes.result.serverInfo.name, "remu-agent-browser");

      const listRes = await mcpCall("tools/list", {}, 2);
      const toolNames = listRes.result.tools.map((tool) => tool.name);
      assert.equal(toolNames.length, 18);
      assert.ok(toolNames.includes("browser_snapshot"));
      assert.ok(toolNames.includes("browser_cookies"));
      assert.ok(toolNames.includes("browser_downloads"));

      // B. Navigate, Snapshot (@eN refs), Fill, Click, Evaluate
      await mcpCall("tools/call", {
        name: "browser_navigate",
        arguments: { action: "goto", url: baseUrl },
      });

      const snapRes = await mcpCall("tools/call", { name: "browser_snapshot", arguments: {} });
      const snapText = snapRes.result.content[0].text;
      assert.match(snapText, /Project Name/);
      assert.match(snapText, /Apply/);

      const inputMatch = snapText.match(/\[@(e\d+)\]\s+textbox\s+"Project Name"/);
      const applyMatch = snapText.match(/\[@(e\d+)\]\s+button\s+"Apply"/);
      assert.ok(inputMatch, `Expected Project Name textbox ref in:\n${snapText}`);
      assert.ok(applyMatch, `Expected Apply button ref in:\n${snapText}`);

      await mcpCall("tools/call", {
        name: "browser_fill",
        arguments: { ref: `@${inputMatch[1]}`, value: "reMU-v0.4" },
      });
      await mcpCall("tools/call", {
        name: "browser_click",
        arguments: { ref: `@${applyMatch[1]}` },
      });

      const evalRes = await mcpCall("tools/call", {
        name: "browser_evaluate",
        arguments: { expression: "document.getElementById('out').textContent" },
      });
      assert.match(evalRes.result.content[0].text, /Applied:reMU-v0\.4/);

      // C. JS confirm() dialog must NOT be auto-dismissed; Agent resolves it explicitly
      // Trigger confirm() asynchronously inside page so evaluate doesn't block
      await mcpCall("tools/call", {
        name: "browser_evaluate",
        arguments: { expression: "setTimeout(() => document.getElementById('confirm-btn').click(), 20); 'armed'" },
      });

      let statusWithDialog = null;
      for (let i = 0; i < 40; i += 1) {
        statusWithDialog = await browser.getStatus();
        if (statusWithDialog.pendingDialog) break;
        await new Promise((r) => setTimeout(r, 50));
      }
      assert.ok(statusWithDialog?.pendingDialog, "Expected pending confirm() dialog");
      assert.equal(statusWithDialog.pendingDialog.type, "confirm");
      assert.equal(statusWithDialog.pendingDialog.message, "Deploy now?");

      await mcpCall("tools/call", {
        name: "browser_handle_dialog",
        arguments: { accept: true },
      });
      await new Promise((r) => setTimeout(r, 120));
      const afterDialog = await mcpCall("tools/call", {
        name: "browser_evaluate",
        arguments: { expression: "document.getElementById('out').textContent" },
      });
      assert.match(afterDialog.result.content[0].text, /Confirmed:true/);

      // D. Persistent Cookies survive a FULL Chrome stop + restart on the same profile!
      await mcpCall("tools/call", {
        name: "browser_navigate",
        arguments: { action: "goto", url: `${baseUrl}/set-cookie` },
      });
      const cookiesBefore = await browser.getCookies("127.0.0.1");
      assert.ok(
        cookiesBefore.some((c) => c.name === "remu_session" && c.value === "secret_token_42"),
        "Expected remu_session cookie after /set-cookie",
      );

      const exported = await browser.exportStorageState(false);
      assert.ok(exported.state.cookies.some((c) => c.name === "remu_session"));

      await browser.stopBrowser();
      await browser.ensureRunning({ initialUrl: baseUrl });
      const cookiesAfterRestart = await browser.getCookies("127.0.0.1");
      assert.ok(
        cookiesAfterRestart.some((c) => c.name === "remu_session" && c.value === "secret_token_42"),
        "Expected remu_session cookie to persist across full Chrome restart!",
      );

      // E. Downloads automatically land in configured downloadDir with exact filename
      const clickDlRes = await mcpCall("tools/call", {
        name: "browser_click",
        arguments: { selector: "#dl-link" },
      });
      assert.equal(clickDlRes.result?.isError, undefined, JSON.stringify(clickDlRes));
      let doneDl = null;
      for (let i = 0; i < 60; i += 1) {
        const st = await browser.getStatus();
        doneDl = st.downloads.find((d) => d.state === "completed");
        if (doneDl) break;
        await new Promise((r) => setTimeout(r, 80));
      }
      assert.ok(doneDl?.savedPath, "Expected completed download with savedPath");
      assert.equal(path.dirname(doneDl.savedPath), downloadDir);
      assert.equal(path.basename(doneDl.savedPath), "quarterly-report.txt");
      assert.equal(await readFile(doneDl.savedPath, "utf8"), "Revenue: $42M\n");

      // E2. Confirm-before-download mode holds file in pending_confirm until user confirms + renames
      await browser.updateConfig({ confirmDownloads: true });
      const clickDlRes2 = await mcpCall("tools/call", {
        name: "browser_click",
        arguments: { selector: "#dl-link" },
      });
      assert.equal(clickDlRes2.result?.isError, undefined, JSON.stringify(clickDlRes2));
      let pendingDl = null;
      for (let i = 0; i < 60; i += 1) {
        const st = await browser.getStatus();
        pendingDl = st.downloads.find((d) => d.state === "pending_confirm");
        if (pendingDl) break;
        await new Promise((r) => setTimeout(r, 80));
      }
      assert.ok(pendingDl, "Expected download to pause in pending_confirm");
      const confirmedDl = await browser.confirmDownload(pendingDl.guid, "custom-renamed.txt");
      assert.equal(confirmedDl.state, "completed");
      assert.equal(path.basename(confirmedDl.savedPath), "custom-renamed.txt");
      assert.equal(await readFile(confirmedDl.savedPath, "utf8"), "Revenue: $42M\n");

      // F. Live WebSocket Viewer: Viewport Sync (540x760), Multi-Tab Switch Back & Forth (monotonic seq!),
      //    and Human Mouse Click + Chinese IME Text Input into <input>!
      const wsViewer = await wsMod.connectWebSocket(bridge.getWsUrl());
      let gotState = false;
      const receivedFrames = [];
      wsViewer.on("message", (data, isBinary) => {
        if (!isBinary && typeof data === "string") {
          const parsed = JSON.parse(data);
          if (parsed.type === "state" && parsed.snapshot?.running) gotState = true;
        } else if (isBinary && Buffer.isBuffer(data) && data.byteLength > 14) {
          if (data[12] === 0xff && data[13] === 0xd8) {
            receivedFrames.push({
              seq: data.readUInt32BE(0),
              width: data.readUInt32BE(4),
              height: data.readUInt32BE(8),
            });
          }
        }
      });

      // F1. Resize viewport to portrait sidebar size (540x760) and verify Chrome innerWidth/innerHeight matches 1:1!
      wsViewer.send(JSON.stringify({ type: "viewport", width: 540, height: 760, dpr: 1.5 }));
      for (let i = 0; i < 60 && !(gotState && receivedFrames.some((f) => f.width === 540 && f.height === 760)); i += 1) {
        await new Promise((r) => setTimeout(r, 80));
      }
      assert.equal(gotState, true, "Expected WS viewer to receive JSON state snapshot");
      assert.ok(
        receivedFrames.some((f) => f.width === 540 && f.height === 760),
        `Expected 540x760 frame, got: ${JSON.stringify(receivedFrames)}`,
      );
      const vpDims = await browser.agentEvaluate(undefined, "({ w: window.innerWidth, h: window.innerHeight })");
      assert.deepEqual(vpDims, { w: 540, h: 760 });

      // F2. Click directly into #user-input via human mouse coords + verify live cursor sync ('text') + type ASCII + Chinese IME text!
      const seenCursors = [];
      browser.on("cursor", (c) => seenCursors.push(c));
      await browser.agentEvaluate(undefined, `window.__m = []; document.addEventListener('mousedown', e => window.__m.push({x:e.clientX,y:e.clientY,t:e.target.id||e.target.tagName,buttons:e.buttons})); 'ok'`);
      const inputCenter = await browser.agentEvaluate(
        undefined,
        `(() => { const r = document.getElementById('user-input').getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`,
      );
      await browser.dispatchInput(undefined, { kind: "mouse", action: "move", x: inputCenter.x, y: inputCenter.y, button: "none", clickCount: 0, modifiers: 0 });
      await new Promise((r) => setTimeout(r, 80));
      assert.ok(seenCursors.includes("text"), `Expected live cursor 'text' over input, got: ${JSON.stringify(seenCursors)}`);
      await browser.dispatchInput(undefined, { kind: "mouse", action: "down", x: inputCenter.x, y: inputCenter.y, button: "left", clickCount: 1, modifiers: 0 });
      await browser.dispatchInput(undefined, { kind: "mouse", action: "up", x: inputCenter.x, y: inputCenter.y, button: "left", clickCount: 1, modifiers: 0 });
      await browser.dispatchInput(undefined, { kind: "text", text: "Hi中文" });
      const typedDiag = await browser.agentEvaluate(
        undefined,
        "({ val: document.getElementById('user-input').value, active: document.activeElement?.id, clicks: window.__m, x: " + inputCenter.x + ", y: " + inputCenter.y + " })",
      );
      assert.equal(typedDiag.val, "Hi中文", JSON.stringify(typedDiag));
      assert.equal(typedDiag.clicks[0].buttons, 1);

      // A raw Enter without its character event never inserts a line break or submits a form.
      await browser.agentEvaluate(undefined, `(() => {
        const editor = document.createElement('textarea');
        document.body.append(editor);
        editor.focus();
        editor.oninput = () => { document.title = editor.value.length + ' edits'; };
      })()`);
      for (const action of ["down", "up"]) {
        await browser.dispatchInput(undefined, {
          kind: "key", action, key: "Enter", code: "Enter", keyCode: 13, modifiers: 0,
        });
      }
      assert.deepEqual(
        await browser.agentEvaluate(undefined, "[document.activeElement.value, document.title]"),
        ["\n", "1 edits"],
      );

      // F3. Open Tab 2 -> inherits 540x760 viewport & advances seq -> switch BACK to Tab 1 -> immediately emits higher seq frame!
      const tab1Id = (await browser.getStatus()).activeTabId;
      const tab2 = await browser.openTab(`${baseUrl}/tab2`);
      const tab2Dims = await browser.agentEvaluate(tab2.id, "({ w: window.innerWidth, h: window.innerHeight })");
      assert.deepEqual(tab2Dims, { w: 540, h: 760 });
      const seqBeforeSwitchBack = receivedFrames.at(-1)?.seq ?? 0;

      await browser.selectTab(tab1Id);
      for (let i = 0; i < 40 && (receivedFrames.at(-1)?.seq ?? 0) <= seqBeforeSwitchBack; i += 1) {
        await new Promise((r) => setTimeout(r, 60));
      }
      const latestAfterSwitchBack = receivedFrames.at(-1);
      assert.ok(
        latestAfterSwitchBack && latestAfterSwitchBack.seq > seqBeforeSwitchBack,
        `Expected fresh higher-seq frame when switching back to Tab 1 (before=${seqBeforeSwitchBack}, after=${latestAfterSwitchBack?.seq})`,
      );
      // Verify frame seqs are strictly monotonic across all tab switches!
      for (let i = 1; i < receivedFrames.length; i += 1) {
        assert.ok(
          receivedFrames[i].seq > receivedFrames[i - 1].seq,
          `Frame seq must strictly increase across tab switches (${receivedFrames[i - 1].seq} -> ${receivedFrames[i].seq})`,
        );
      }
      wsViewer.close();

      // Content opened by page JS is a real, separately navigable tab. Closing it returns to its opener.
      await browser.agentEvaluate(tab1Id, "window.open('/tab2', '_blank'); true");
      let popup;
      for (let i = 0; i < 60; i++) {
        const state = await browser.getStatus();
        popup = state.tabs.find((tab) => tab.openerTabId === tab1Id && tab.id === state.activeTabId);
        if (popup?.url === `${baseUrl}/tab2` && popup.title === "Second Tab") break;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      assert.equal(popup?.url, `${baseUrl}/tab2`);
      assert.equal((await browser.getStatus()).tabs.length, 3);
      await browser.navigate(popup.id, baseUrl);
      assert.ok((await browser.agentWaitFor(popup.id, { selector: "#user-input", timeoutMs: 3000 })).matched);
      await browser.agentEvaluate(popup.id, "history.pushState({}, '', '/routed'); true");
      const routed = await browser.getStatus();
      assert.equal(routed.tabs.length, 3);
      assert.equal(routed.tabs.find((tab) => tab.id === popup.id)?.url, `${baseUrl}/routed`);
      let frame;
      for (let i = 0; i < 40 && !frame; i++) {
        frame = await browser.pollFrame(undefined, latestAfterSwitchBack.seq);
        if (!frame) await new Promise((resolve) => setTimeout(resolve, 50));
      }
      assert.equal(frame?.tabId, popup.id);
      assert.ok(frame.base64);
      await browser.closeTab(popup.id);
      assert.equal((await browser.getStatus()).activeTabId, tab1Id);
      await browser.dispatchInput(popup.id, { kind: "text", text: "late input" });
      assert.equal(await browser.agentEvaluate(tab1Id, "document.querySelector('textarea').value"), "\n");

      // The first page script may block before load completes. Resolve it only on its own tab.
      const blocked = await browser.openTab(`${baseUrl}/confirm-on-load`);
      for (let i = 0; i < 40 && !(await browser.getStatus()).pendingDialog; i++) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      await browser.handleDialog(popup.id, false);
      assert.equal((await browser.getStatus()).pendingDialog?.tabId, blocked.id);
      await browser.handleDialog(blocked.id, true);
      assert.ok((await browser.agentWaitFor(blocked.id, { text: "Accepted", timeoutMs: 3000 })).matched);
      await browser.closeTab(blocked.id);

      // G. Generated standalone CLI script works out of the box
      const cliOut = await execFileAsync(process.execPath, [bridge.getCliScriptPath(), "status"], {
        timeout: 15_000,
      });
      assert.match(cliOut.stdout, /running.*true/);
    } finally {
      await bridge.stop();
      await browser.dispose();
      fixtureServer.closeAllConnections?.();
      await new Promise((resolve) => fixtureServer.close(resolve));
    }
  },
);
