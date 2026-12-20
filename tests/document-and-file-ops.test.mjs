import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const tempDir = await mkdtemp(path.join(tmpdir(), "remu-doc-test-"));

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

const fileOps = await importTs("src/backend/file-ops.ts", "node");
const docMod = await importTs("src/web/document-enhancer.ts", "neutral");
const splitMod = await importTs("src/web/split-model.ts", "neutral");
const packMod = await importTs("src/shared/task-packs.ts", "neutral");

test.after(async () => {
  await rm(tempDir, { recursive: true, force: true });
});

test("parseDshFileAddress decodes session and absolute URIs and classifies preview renderers", () => {
  const sess = docMod.parseDshFileAddress("dsh-resource://file/session/s%3A1/docs/my%20paper.pdf");
  assert.deepEqual(sess, { scope: "session", sessionId: "s:1", path: "docs/my paper.pdf" });

  const abs = docMod.parseDshFileAddress("dsh-resource://file/absolute/Users/me/notes.md");
  assert.deepEqual(abs, { scope: "absolute", path: "/Users/me/notes.md" });

  assert.equal(docMod.parseDshFileAddress("https://example.com/a.pdf"), undefined);

  assert.equal(docMod.isPdfPreviewId("@deepseek-ai/dsh-client-ui-sidebar-documentpreview/pdf", "text"), true);
  assert.equal(docMod.isPdfPreviewId("@deepseek-ai/dsh-client-ui-sidebar-documentpreview/code", "text"), false);
  assert.equal(docMod.isEditablePreviewId("@deepseek-ai/dsh-client-ui-sidebar-documentpreview/markdown", "text"), true);
  assert.equal(docMod.isEditablePreviewId("@deepseek-ai/dsh-client-ui-sidebar-documentpreview/code", "text"), true);
  assert.equal(docMod.isEditablePreviewId("@deepseek-ai/dsh-client-ui-sidebar-documentpreview/plain", "text"), true);
  assert.equal(docMod.isEditablePreviewId("@deepseek-ai/dsh-client-ui-sidebar-documentpreview/text", "text"), true);
  assert.equal(docMod.isEditablePreviewId("", "text"), true);
  assert.equal(docMod.isEditablePreviewId("@deepseek-ai/dsh-client-ui-sidebar-documentpreview/pdf", "text"), false);
  assert.equal(docMod.isEditablePreviewId("@deepseek-ai/dsh-client-ui-sidebar-documentpreview/excel", "text"), false);
  assert.equal(docMod.isEditablePreviewId("@deepseek-ai/dsh-client-ui-sidebar-documentpreview/image", "text"), false);
  assert.equal(docMod.isEditablePreviewId("@deepseek-ai/dsh-client-ui-sidebar-documentpreview/plain", "unsupported"), false);
  assert.equal(docMod.isEditablePreviewId("@deepseek-ai/dsh-client-ui-sidebar-documentpreview/text", "unsupported"), false);
});

test("the edit shortcut uses the native preview tab and leaves an active host editor alone", (t) => {
  const doc = new EventTarget();
  globalThis.document = doc;
  t.after(() => { delete globalThis.document; });
  const attributes = { "data-textpreview-state": "text", "data-document-preview": "example/markdown" };
  const editTab = { click: () => { preview.dataset.textpreviewMode = "edit"; } };
  const preview = Object.assign(new EventTarget(), {
    isConnected: true,
    dataset: { textpreviewMode: "preview" },
    getAttribute: (name) => attributes[name] ?? null,
    hasAttribute: (name) => name in attributes,
    querySelector: (selector) => selector.includes("doc-mode-") ? editTab : null,
  });
  doc.querySelectorAll = () => [preview];
  doc.closest = () => preview;
  const enhancer = new docMod.DocumentPreviewEnhancer({ dom: {} });
  t.after(() => enhancer.dispose());
  enhancer.sync(doc);
  const shortcut = () => Object.assign(new Event("keydown", { cancelable: true }), { key: "e", metaKey: true });
  doc.dispatchEvent(shortcut());
  assert.equal(preview.dataset.textpreviewMode, "edit");
  assert.equal(doc.dispatchEvent(shortcut()), true);
});

test("file-ops supports atomic text read/write, optimistic conflict guard, BOM, symlinks, and rejects binary", async () => {
  const workDir = await mkdtemp(path.join(tempDir, "ws-"));
  const filePath = path.join(workDir, "notes.md");
  await writeFile(filePath, "\uFEFF# Hello\nLine 2\n", "utf8");

  // Relative path resolution via cwd + BOM detection
  const read1 = await fileOps.readLocalTextFile("notes.md", workDir);
  assert.equal(read1.absolutePath, filePath);
  assert.equal(read1.hasBom, true);
  assert.equal(read1.content, "# Hello\nLine 2\n");
  assert.equal(read1.eol, "LF");

  // Save with matching SHA-256 succeeds and preserves BOM
  const write1 = await fileOps.writeLocalTextFile({
    path: "notes.md",
    cwd: workDir,
    content: "# Hello\nLine 2 updated\n",
    expectedSha256: read1.sha256,
    preserveBom: read1.hasBom,
  });
  assert.equal(write1.ok, true);
  const rawAfter = await readFile(filePath);
  assert.equal(rawAfter[0], 0xef);
  assert.equal(rawAfter[1], 0xbb);
  assert.equal(rawAfter[2], 0xbf);
  assert.equal(rawAfter.subarray(3).toString("utf8"), "# Hello\nLine 2 updated\n");

  // External concurrent edit triggers optimistic conflict guard unless force=true
  await writeFile(filePath, "# Agent edited externally\n", "utf8");
  const conflictRes = await fileOps.writeLocalTextFile({
    path: filePath,
    content: "# User edit\n",
    expectedSha256: write1.sha256,
  });
  assert.equal(conflictRes.ok, false);
  assert.equal(conflictRes.conflict, true);

  const forcedRes = await fileOps.writeLocalTextFile({
    path: filePath,
    content: "# Forced save\n",
    expectedSha256: write1.sha256,
    force: true,
  });
  assert.equal(forcedRes.ok, true);
  assert.equal(await readFile(filePath, "utf8"), "# Forced save\n");

  // Symlink write updates symlink target without breaking the symlink
  const linkPath = path.join(workDir, "notes-link.md");
  await symlink(filePath, linkPath);
  const symRes = await fileOps.writeLocalTextFile({
    path: linkPath,
    content: "# Via symlink\n",
    force: true,
  });
  assert.equal(symRes.ok, true);
  assert.equal(await readFile(filePath, "utf8"), "# Via symlink\n");

  // Binary file with NUL bytes is rejected cleanly
  const binPath = path.join(workDir, "sample.bin");
  await writeFile(binPath, Buffer.from([0x25, 0x50, 0x44, 0x46, 0x00, 0x01, 0x02]));
  await assert.rejects(() => fileOps.readLocalTextFile(binPath), { code: "BINARY_FILE" });

  // UTF-16 LE BOM (common on Windows PowerShell/Notepad) reads and round-trips cleanly
  const utf16Path = path.join(workDir, "win-utf16.txt");
  const utf16Body = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("hello Windows\r\n第二行", "utf16le")]);
  await writeFile(utf16Path, utf16Body);
  const readUtf16 = await fileOps.readLocalTextFile(utf16Path);
  assert.equal(readUtf16.encoding, "utf-16le");
  assert.equal(readUtf16.hasBom, true);
  assert.equal(readUtf16.eol, "CRLF");
  assert.equal(readUtf16.content, "hello Windows\r\n第二行");

  const writeUtf16 = await fileOps.writeLocalTextFile({
    path: utf16Path,
    content: "updated UTF-16LE\r\n",
    expectedSha256: readUtf16.sha256,
    preserveBom: true,
    encoding: "utf-16le",
  });
  assert.equal(writeUtf16.ok, true);
  const rawUtf16After = await readFile(utf16Path);
  assert.equal(rawUtf16After[0], 0xff);
  assert.equal(rawUtf16After[1], 0xfe);
  assert.equal(rawUtf16After.subarray(2).toString("utf16le"), "updated UTF-16LE\r\n");

  // file:// URI and NFC/NFD Unicode filenames resolve cleanly
  const readViaFileUri = await fileOps.readLocalTextFile(pathToFileURL(filePath).href);
  assert.equal(readViaFileUri.content, "# Via symlink\n");

  const nfcName = "café.txt".normalize("NFC");
  const nfdName = "café.txt".normalize("NFD");
  const unicodePath = path.join(workDir, nfcName);
  await writeFile(unicodePath, "unicode ok", "utf8");
  const readUnicode = await fileOps.readLocalTextFile(path.join(workDir, nfdName));
  assert.equal(readUnicode.content, "unicode ok");
});

test("workspace PDFs cannot be mistaken for editable text even without NUL bytes", async () => {
  const file = path.join(tempDir, "plain.pdf");
  await writeFile(file, "%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF");
  await assert.rejects(fileOps.readLocalTextFile(file), { code: "BINARY_FILE" });
});

test("preview reads large files in bounded Host messages and rejects mixed revisions", async () => {
  const file = path.join(tempDir, "large.txt");
  const content = "测试🙂".repeat(160_000);
  await writeFile(file, content);
  const backend = {
    async invoke(method, params) {
      const result = method === "file.readText"
        ? await fileOps.readTextForRpc(params.path)
        : await fileOps.readBinaryChunk(params.path, params.offset);
      assert.ok(Buffer.byteLength(JSON.stringify(result)) < 2 * 1024 * 1024);
      return result;
    },
  };
  const text = await docMod.readPreviewText(backend, file);
  assert.equal(text.content, content);
  assert.deepEqual(Buffer.from(await docMod.readPreviewBytes(backend, file)), Buffer.from(content));
  await assert.rejects(fileOps.readBinaryChunk(file, -1), { code: "INVALID_OFFSET" });
  await assert.rejects(docMod.readPreviewBytes({
    async invoke(method, params) {
      const result = await backend.invoke(method, params);
      if (params.offset === 0) await writeFile(file, content + "changed");
      return result;
    },
  }, file), /changed/i);
});

test("saving an open file after an external delete requires explicit overwrite", async () => {
  const file = path.join(tempDir, "deleted.txt");
  await writeFile(file, "old");
  const { sha256, mtimeMs } = await fileOps.readLocalTextFile(file);
  await rm(file);
  const edit = { path: file, content: "draft" };
  for (const expected of [{ expectedSha256: sha256 }, { expectedMtimeMs: mtimeMs }]) {
    const result = await fileOps.writeLocalTextFile({ ...edit, ...expected });
    assert.equal(result.conflict, true);
    await assert.rejects(readFile(file), { code: "ENOENT" });
  }
  await fileOps.writeLocalTextFile({ ...edit, expectedSha256: sha256, force: true });
  assert.equal(await readFile(file, "utf8"), "draft");
});

test("Windows drive paths, remote POSIX normalization, Relay subpath URLs, and candidate fallbacks work cleanly", () => {
  // Windows leading-slash drive paths (`/C:/...`) normalize properly on win32
  assert.equal(
    fileOps.resolveLocalFilePath("/C:/Users/Alice/notes.md", undefined, "win32"),
    "C:\\Users\\Alice\\notes.md",
  );
  assert.equal(
    fileOps.resolveLocalFilePath("src/app.ts", "/D:/Work/repo", "win32"),
    "D:\\Work\\repo\\src\\app.ts",
  );

  // parseDshFileAddress handles leading-slash Windows drive & literal `%` in filenames safely
  assert.deepEqual(
    docMod.parseDshFileAddress("dsh-resource://file/session/s1//C:/Users/Alice/readme.md"),
    { scope: "session", sessionId: "s1", path: "C:/Users/Alice/readme.md" },
  );
  assert.deepEqual(
    docMod.parseDshFileAddress("dsh-resource://file/session/s1/reports/100%_final.md"),
    { scope: "session", sessionId: "s1", path: "reports/100%_final.md" },
  );

  // isAbsoluteFilePath recognizes Windows UNC, tilde home, and file:// URIs
  assert.equal(docMod.isAbsoluteFilePath("\\\\wsl.localhost\\Ubuntu\\home\\a.txt"), true);
  assert.equal(docMod.isAbsoluteFilePath("~/notes.md"), true);
  assert.equal(docMod.isAbsoluteFilePath("file:///Users/a/b.txt"), true);
  assert.equal(docMod.isAbsoluteFilePath("src/index.ts"), false);

  // Remote download URL preserves subpath/Relay baseURI and normalizes Windows `\` -> `/`
  const remoteUrl = docMod.buildWorkspaceDownloadUrl(
    "web-remote:abc",
    "src\\server\\main.py",
    "https://relay.example/s/team-1/index.html",
    true,
  );
  assert.equal(
    remoteUrl,
    "https://relay.example/s/team-1/api/workspace-file/download?sessionId=web-remote%3Aabc&path=src%2Fserver%2Fmain.py",
  );

  // Candidate path builder strips `:line:col` suffixes without breaking Windows `C:`
  assert.deepEqual(
    docMod.collectCandidatePaths("C:/Users/Alice/app.ts:42:10", "src/app.ts"),
    ["C:/Users/Alice/app.ts:42:10", "src/app.ts", "C:/Users/Alice/app.ts"],
  );
});

test("findThreadInWorkspace locates open tabs across split panes for tab-first sub-thread routing", () => {
  let state = splitMod.createInitialWorkspaceState();
  state = splitMod.openThreadInPane(state, "pane-1", { projectKey: "projA", threadId: "root-1" });
  const split = splitMod.splitPane(state, "pane-1", "right", { projectKey: "projA", threadId: "sub-1" });
  state = split.state;

  assert.equal(splitMod.countTotalOpenThreads(state), 2);
  assert.deepEqual(splitMod.findThreadInWorkspace(state, "sub-1"), {
    paneId: split.newPaneId,
    projectKey: "projA",
  });
  assert.equal(splitMod.findThreadInWorkspace(state, "sub-not-open"), null);
});

test("task-packs CRUD supports project scoping, custom icon/style, exclusive assignment, rename, and ungroup", () => {
  const r1 = packMod.createTaskPack([], {
    projectKey: "projA",
    name: "UI Polish",
    icon: { preset: "uiDesign", color: "terracotta", colorMode: "duotone" },
    color: "terracotta",
    borderStyle: "subtle",
    initialSessionId: "s1",
  });
  let packs = r1.packs;
  assert.equal(packs.length, 1);
  assert.deepEqual(packs[0].sessionIds, ["s1"]);
  assert.equal(packs[0].icon.preset, "uiDesign");

  // Create second pack seeded with s1 -> automatically detaches s1 from pack 1!
  const r2 = packMod.createTaskPack(packs, {
    projectKey: "projA",
    name: "Paper Figures",
    initialSessionId: "s1",
  });
  packs = r2.packs;
  assert.deepEqual(packMod.findPackById(packs, r1.created.id).sessionIds, []);
  assert.deepEqual(packMod.findPackById(packs, r2.created.id).sessionIds, ["s1"]);

  // Assign s2 to pack 1 and rename pack 1
  packs = packMod.assignSessionToTaskPack(packs, "projA", "s2", r1.created.id);
  packs = packMod.updateTaskPack(packs, r1.created.id, { name: "Frontend Polish", collapsed: true });
  assert.equal(packMod.findPackById(packs, r1.created.id).name, "Frontend Polish");
  assert.equal(packMod.findPackById(packs, r1.created.id).collapsed, true);

  // Assigning s2 to pack 2 moves it cleanly and auto-expands pack 2
  packs = packMod.assignSessionToTaskPack(packs, "projA", "s2", r2.created.id);
  assert.deepEqual(packMod.findPackById(packs, r1.created.id).sessionIds, []);
  assert.deepEqual(packMod.findPackById(packs, r2.created.id).sessionIds, ["s2", "s1"]);

  // Sanitizer enforces 1-pack-per-session invariant and drops invalid entries
  const clean = packMod.sanitizeTaskPacks([
    ...packs,
    { id: "bad-empty-name", projectKey: "projA", name: "   ", sessionIds: [] },
  ]);
  assert.equal(clean.length, 2);

  // Remove session back to project root & delete pack
  packs = packMod.removeSessionFromTaskPacks(packs, "projA", "s2");
  assert.deepEqual(packMod.findPackById(packs, r2.created.id).sessionIds, ["s1"]);
  packs = packMod.deleteTaskPack(packs, r2.created.id);
  assert.equal(packs.length, 1);
});
