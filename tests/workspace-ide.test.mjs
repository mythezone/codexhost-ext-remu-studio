import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

const tempDir = await mkdtemp(path.join(tmpdir(), "remu-ide-test-"));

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

const fsMod = await importTs("src/backend/workspace-fs.ts", "node");
const copilotMod = await importTs("src/backend/copilot-quota.ts", "node");
const settingsMod = await importTs("src/shared/settings.ts", "neutral");

test.after(async () => {
  await rm(tempDir, { recursive: true, force: true });
});

test("workspace-fs creates text docs & folders safely, blocks path escape, renames, searches, and deletes", async () => {
  const ws = await mkdtemp(path.join(tempDir, "ws-"));

  // 1. Direct nested text document creation
  const created = await fsMod.createWorkspaceTextFile(ws, "docs/notes.md", "# Hello IDE\nLine two\n");
  assert.equal(created.relativePath, "docs/notes.md");
  assert.equal(created.content, "# Hello IDE\nLine two\n");
  assert.equal(await readFile(path.join(ws, "docs/notes.md"), "utf8"), "# Hello IDE\nLine two\n");

  // 2. Exclusive create refuses overwriting existing file
  await assert.rejects(
    () => fsMod.createWorkspaceTextFile(ws, "docs/notes.md", "overwrite"),
    (err) => err?.code === "ALREADY_EXISTS",
  );

  // 3. Path traversal outside workspace root is strictly blocked
  await assert.rejects(
    () => fsMod.createWorkspaceTextFile(ws, "../escaped.txt", "nope"),
    (err) => err?.code === "PATH_ESCAPE",
  );

  // 4. Create folder + list directory sorting (dirs before files)
  await fsMod.createWorkspaceDir(ws, "src");
  await fsMod.createWorkspaceTextFile(ws, "README.md", "Project README\n");
  const rootList = await fsMod.listWorkspaceDir(ws, "");
  assert.deepEqual(
    rootList.entries.map((e) => `${e.isDir ? "d" : "f"}:${e.name}`),
    ["d:docs", "d:src", "f:README.md"],
  );

  // 5. File search & full-text search
  const fileHits = await fsMod.searchWorkspaceFiles(ws, "notes");
  assert.equal(fileHits.length, 1);
  assert.equal(fileHits[0].relativePath, "docs/notes.md");

  const textHits = await fsMod.searchWorkspaceText(ws, "hello ide");
  assert.equal(textHits.length, 1);
  assert.equal(textHits[0].relativePath, "docs/notes.md");
  assert.equal(textHits[0].line, 1);

  // 6. Rename & delete
  const renamed = await fsMod.renameWorkspaceEntry(ws, "docs/notes.md", "docs/spec.md");
  assert.equal(renamed.relativePath, "docs/spec.md");
  assert.equal(existsSync(path.join(ws, "docs/spec.md")), true);
  assert.equal(existsSync(path.join(ws, "docs/notes.md")), false);

  await fsMod.deleteWorkspaceEntry(ws, "docs/spec.md");
  assert.equal(existsSync(path.join(ws, "docs/spec.md")), false);

  // 7. Image preview data URL
  const tinyPng = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=",
    "base64",
  );
  await writeFile(path.join(ws, "logo.png"), tinyPng);
  const img = await fsMod.readWorkspaceImagePreview(ws, "logo.png");
  assert.equal(img.mime, "image/png");
  assert.ok(img.dataUrl.startsWith("data:image/png;base64,"));

  // A larger data URL would exceed the Host message limit before the browser sees it.
  await writeFile(path.join(ws, "large.png"), Buffer.concat([tinyPng, Buffer.alloc(1_600_000)]));
  const large = await fsMod.readWorkspaceImagePreview(ws, "large.png");
  assert.ok(JSON.stringify(large).length < 2 * 1024 * 1024);
  assert.equal(large.absolutePath, path.join(await realpath(ws), "large.png"));
  assert.equal(large.mime, "image/png");
});

test("Markdown file links resolve relative to their document and stay inside its workspace", async () => {
  const ws = await mkdtemp(path.join(tempDir, "links-"));
  await fsMod.createWorkspaceTextFile(ws, "docs/readme.md", "preview");
  await writeFile(path.join(ws, "中文 Test.PDF"), "%PDF-1.4");
  const target = await fsMod.resolveWorkspaceLink(ws, "docs/readme.md", "../中文%20Test.PDF");
  assert.equal(target.absolutePath, path.join(await realpath(ws), "中文 Test.PDF"));
  assert.equal(target.relativePath, "中文 Test.PDF");
  for (const href of ["../../other.txt", "%2e%2e/%2e%2e/out", "https://example.com", "/tmp/file", "file:///tmp/file"]) {
    await assert.rejects(fsMod.resolveWorkspaceLink(ws, "docs/readme.md", href));
  }
});

test("settings normalize enableWorkspaceIde & projectExtraDirs cleanly", () => {
  assert.equal(settingsMod.normalizeSettings({}).enableWorkspaceIde, true);
  assert.equal(settingsMod.normalizeSettings({ enableWorkspaceIde: false }).enableWorkspaceIde, false);

  // projectExtraDirs deduplication, primary-root exclusion & alias lookup
  let map = settingsMod.addProjectExtraDir({}, "/repo/main/", "/repo/extra-a/", "/repo/main");
  map = settingsMod.addProjectExtraDir(map, "/repo/main", "/repo/extra-b", "/repo/main");
  // Duplicate & primary-root ignored
  map = settingsMod.addProjectExtraDir(map, "/repo/main", "/repo/extra-a", "/repo/main");
  map = settingsMod.addProjectExtraDir(map, "/repo/main", "/repo/main/", "/repo/main");

  assert.deepEqual(
    settingsMod.getProjectExtraDirs(map, ["/repo/main/"], "/repo/main"),
    ["/repo/extra-a", "/repo/extra-b"],
  );

  // Round-trip through normalizeSettings
  const normalized = settingsMod.normalizeSettings({ projectExtraDirs: map });
  assert.deepEqual(
    settingsMod.getProjectExtraDirs(normalized.projectExtraDirs, ["/repo/main"], "/repo/main"),
    ["/repo/extra-a", "/repo/extra-b"],
  );

  // Remove extra dir
  const afterRemove = settingsMod.removeProjectExtraDir(
    normalized.projectExtraDirs,
    ["/repo/main"],
    "/repo/extra-a/",
  );
  assert.deepEqual(
    settingsMod.getProjectExtraDirs(afterRemove, ["/repo/main"], "/repo/main"),
    ["/repo/extra-b"],
  );
});

test("validateLocalDir & listLocalSubdirectories verify folders, list subdirs, and reject files or missing paths", async () => {
  const dir = await mkdtemp(path.join(tempDir, "valid-dir-"));
  const subA = path.join(dir, "alpha-folder");
  const subB = path.join(dir, "beta-folder");
  const filePath = path.join(dir, "sample.txt");
  await fsMod.createWorkspaceDir(dir, "alpha-folder");
  await fsMod.createWorkspaceDir(dir, "beta-folder");
  await writeFile(filePath, "hello");

  const ok = await fsMod.validateLocalDir(dir);
  assert.equal(ok.absolutePath, await realpath(dir));
  assert.equal(ok.name, path.basename(dir));

  const listed = await fsMod.listLocalSubdirectories(dir);
  assert.equal(listed.ok, true);
  assert.equal(listed.currentDir, await realpath(dir));
  assert.deepEqual(
    listed.dirs.map((d) => d.name),
    ["alpha-folder", "beta-folder"],
  );
  assert.equal(listed.dirs[0].path, await realpath(subA));
  assert.equal(listed.dirs[1].path, await realpath(subB));

  await assert.rejects(
    () => fsMod.validateLocalDir(filePath),
    (err) => err?.code === "NOT_DIRECTORY",
  );
  await assert.rejects(
    () => fsMod.validateLocalDir(path.join(dir, "does-not-exist-xyz")),
    (err) => err?.code === "NOT_FOUND",
  );
});

test("parseCopilotInternalUserQuota handles Pro+ snapshots, Free quotas, tones, and invalid payloads", () => {
  const pro = copilotMod.parseCopilotInternalUserQuota({
    copilot_plan: "individual_max",
    quota_reset_date_utc: "2027-01-01T00:00:00.000Z",
    quota_snapshots: {
      premium_interactions: {
        entitlement: 20000,
        remaining: 19013,
        percent_remaining: 95.065,
        unlimited: false,
      },
      chat: {
        entitlement: 0,
        remaining: 0,
        percent_remaining: 100,
        unlimited: true,
      },
    },
  });
  assert.equal(pro.available, true);
  assert.equal(pro.planLabel, "Pro+");
  assert.equal(pro.remainingPercent, 95.1);
  assert.equal(pro.tone, "normal");
  assert.equal(pro.windows.length, 2);
  assert.equal(pro.windows[0].id, "premium_interactions");
  assert.equal(pro.windows[0].remaining, 19013);
  assert.equal(pro.windows[0].entitlement, 20000);

  // Warning & Critical tone thresholds
  const warn = copilotMod.parseCopilotInternalUserQuota({
    copilot_plan: "individual",
    quota_snapshots: {
      premium_interactions: { entitlement: 300, remaining: 60, percent_remaining: 20, unlimited: false },
    },
  });
  assert.equal(warn.tone, "warn");

  const crit = copilotMod.parseCopilotInternalUserQuota({
    copilot_plan: "individual",
    quota_snapshots: {
      premium_interactions: { entitlement: 300, remaining: 15, percent_remaining: 5, unlimited: false },
    },
  });
  assert.equal(crit.tone, "critical");

  // Free tier legacy limited_user_quotas fallback
  const free = copilotMod.parseCopilotInternalUserQuota({
    copilot_plan: "free",
    limited_user_reset_date: "2027-01-01",
    limited_user_quotas: { chat: 25, completions: 1000 },
    monthly_quotas: { chat: 50, completions: 2000 },
  });
  assert.equal(free.available, true);
  assert.equal(free.planLabel, "Free");
  assert.equal(free.remainingPercent, 50);
  assert.equal(free.windows.length, 2);

  // Invalid / empty payload
  const empty = copilotMod.parseCopilotInternalUserQuota(null);
  assert.equal(empty.available, false);
});
