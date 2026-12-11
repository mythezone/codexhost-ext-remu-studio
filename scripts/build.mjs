import { build, transform } from "esbuild";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { gzipSync } from "node:zlib";

const EMBEDPDF_DIST = path.resolve("node_modules/@embedpdf/viewer/dist");
const EMBEDPDF_PKG = path.resolve("node_modules/@embedpdf/viewer/package.json");
const MAX_SCRIPT_BYTES = 2 * 1024 * 1024; // CodexHost DESKTOP_EXTENSION_SCRIPT_MAX_BYTES
const MAX_ASSET_BYTES = 16 * 1024 * 1024; // CodexHost DESKTOP_EXTENSION_ASSET_MAX_BYTES

/**
 * Package @embedpdf/viewer v3 as 100% same-origin local extension assets:
 * - Every JS module & Web Worker is minified and emitted as `embedpdf/*.mjs` (< 2 MiB each),
 *   served directly by CodexHost at `/api/extensions/assets/<id>/<activation>/<digest>/embedpdf/*.mjs`.
 * - `embedpdf.wasm` (PDFium WASM) is gzip-compressed into `assets/embedpdf/wasm.json` (< 16 MiB),
 *   fetched same-origin once and decompressed locally via DecompressionStream("gzip").
 * This requires ZERO cross-origin iframes (preventing Tauri Desktop Shell from opening the system browser),
 * ZERO external network access, and works identically in Desktop Shell, Web, and LAN/iPad browsers.
 */
async function bundleEmbedPdfAssets(stageDir) {
  if (!existsSync(EMBEDPDF_DIST)) {
    throw new Error(`Missing @embedpdf/viewer dist at ${EMBEDPDF_DIST}. Run npm install first.`);
  }
  const pkg = JSON.parse(await readFile(EMBEDPDF_PKG, "utf8"));
  const visited = new Set();
  const queue = ["embedpdf.js", "embedpdf-worker.js", "encoder-worker.js"];
  const jsFiles = [];

  while (queue.length > 0) {
    const rel = queue.shift();
    if (!rel || visited.has(rel)) continue;
    const full = path.join(EMBEDPDF_DIST, rel);
    if (!existsSync(full)) continue;
    visited.add(rel);
    const src = await readFile(full, "utf8");
    jsFiles.push({ rel, src });
    for (const match of src.matchAll(/(?:from\s*|import\s*\(\s*|new\s+URL\s*\(\s*)["'](\.\.?\/[^"']+)["']/g)) {
      const next = path.posix.normalize(path.posix.join(path.posix.dirname(rel), match[1]));
      if (next.endsWith(".js") && !visited.has(next)) queue.push(next);
    }
  }

  jsFiles.sort((a, b) => a.rel.localeCompare(b.rel));
  const outEmbedDir = path.join(stageDir, "embedpdf");
  await mkdir(outEmbedDir, { recursive: true });

  let totalMjsBytes = 0;
  let largestMjs = { rel: "", bytes: 0 };

  for (const item of jsFiles) {
    // Rewrite relative `.js` ESM imports and worker `new URL(...)` specifiers to `.mjs`.
    const rewritten = item.src.replace(
      /((?:from\s*|import\s*\(\s*|new\s+URL\s*\(\s*))(["'])(\.\.?\/[^"']+?)\.js\2/g,
      "$1$2$3.mjs$2",
    );
    const transformed = await transform(rewritten, {
      loader: "js",
      minify: true,
      target: "es2022",
      charset: "utf8",
    });
    const outRel = item.rel.replace(/\.js$/u, ".mjs");
    const buf = Buffer.from(transformed.code, "utf8");
    if (buf.byteLength > MAX_SCRIPT_BYTES) {
      throw new Error(
        `EmbedPDF module ${outRel} (${buf.byteLength} bytes) exceeds CodexHost 2 MiB script limit!`,
      );
    }
    totalMjsBytes += buf.byteLength;
    if (buf.byteLength > largestMjs.bytes) {
      largestMjs = { rel: outRel, bytes: buf.byteLength };
    }
    const dest = path.join(outEmbedDir, ...outRel.split("/"));
    await mkdir(path.dirname(dest), { recursive: true });
    await writeFile(dest, buf);
  }

  // Package embedpdf.wasm (PDFium WASM) as a gzipped JSON data asset under `assets/embedpdf/wasm.json`.
  const wasmPath = path.join(EMBEDPDF_DIST, "embedpdf.wasm");
  if (!existsSync(wasmPath)) {
    throw new Error(`Missing embedpdf.wasm at ${wasmPath}`);
  }
  const wasmBytes = await readFile(wasmPath);
  const wasmDigest = createHash("sha256").update(wasmBytes).digest("hex").slice(0, 16);
  const wasmGzBase64 = gzipSync(wasmBytes, { level: 9 }).toString("base64");
  const wasmJson = JSON.stringify({
    version: String(pkg.version || "3"),
    digest: wasmDigest,
    byteLength: wasmBytes.byteLength,
    wasmGzBase64,
  });
  const wasmJsonBuf = Buffer.from(wasmJson, "utf8");
  if (wasmJsonBuf.byteLength > MAX_ASSET_BYTES) {
    throw new Error(
      `assets/embedpdf/wasm.json (${wasmJsonBuf.byteLength} bytes) exceeds CodexHost 16 MiB asset limit!`,
    );
  }
  const outAssetsDir = path.join(stageDir, "assets", "embedpdf");
  await mkdir(outAssetsDir, { recursive: true });
  await writeFile(path.join(outAssetsDir, "wasm.json"), wasmJsonBuf);

  console.log(
    `Packed EmbedPDF v${pkg.version} same-origin (${jsFiles.length} .mjs files = ${(totalMjsBytes / 1024 / 1024).toFixed(2)} MB, max=${largestMjs.rel} ${(largestMjs.bytes / 1024).toFixed(0)} KB; wasm.json = ${(wasmJsonBuf.byteLength / 1024 / 1024).toFixed(2)} MB, digest=${wasmDigest})`,
  );
}

const manifest = JSON.parse(await readFile("manifest.json", "utf8"));
const stage = await mkdtemp(".remu-build-");

try {
  for (const target of ["page", "web"]) {
    const config = manifest[target];
    if (!config) continue;
    await build({
      entryPoints: [`src/${target}/index.ts`],
      outfile: path.join(stage, config.entry),
      format: "esm",
      platform: "browser",
      target: "es2022",
      bundle: true,
      charset: "utf8",
    });
    if (config.style) {
      const css = await readFile(`src/${target}/style.css`, "utf8");
      await writeFile(path.join(stage, config.style), css, "utf8");
    }
  }

  if (manifest.backend?.entry) {
    await build({
      entryPoints: ["src/backend/index.ts"],
      outfile: path.join(stage, manifest.backend.entry),
      format: "esm",
      platform: "node",
      target: "node20",
      bundle: true,
      charset: "utf8",
    });
  }

  await bundleEmbedPdfAssets(stage);

  // Build offline same-origin CodeMirror 6 IDE runtime (`ide/codemirror.mjs`, < 2 MiB)
  const ideOutPath = path.join(stage, "ide", "codemirror.mjs");
  await mkdir(path.dirname(ideOutPath), { recursive: true });
  await build({
    entryPoints: ["src/ide/codemirror-runtime.ts"],
    outfile: ideOutPath,
    format: "esm",
    platform: "browser",
    target: "es2022",
    bundle: true,
    minify: true,
    charset: "utf8",
  });
  const ideBytes = (await readFile(ideOutPath)).byteLength;
  if (ideBytes > MAX_SCRIPT_BYTES) {
    throw new Error(`ide/codemirror.mjs (${ideBytes} bytes) exceeds CodexHost 2 MiB script limit!`);
  }
  console.log(`Built offline CodeMirror 6 IDE runtime ide/codemirror.mjs (${(ideBytes / 1024).toFixed(0)} KB)`);

  // Copy bundled Nano Banana 3D studio icon assets (`assets/icons/*.png` + `assets/icons/index.json`)
  const iconsSrcDir = path.resolve("assets/icons");
  if (existsSync(iconsSrcDir)) {
    const iconsDstDir = path.join(stage, "assets", "icons");
    await mkdir(iconsDstDir, { recursive: true });
    let iconCount = 0;
    for (const ent of await readdir(iconsSrcDir, { withFileTypes: true })) {
      if (!ent.isFile()) continue;
      if (!ent.name.endsWith(".png") && ent.name !== "index.json") continue;
      await copyFile(path.join(iconsSrcDir, ent.name), path.join(iconsDstDir, ent.name));
      iconCount += 1;
    }
    console.log(`Copied ${iconCount} 3D studio icon files to dist/assets/icons/`);
  }

  for (const asset of [manifest.icon, ...(manifest.screenshots ?? [])].filter(Boolean)) {
    const target = path.join(stage, asset);
    await mkdir(path.dirname(target), { recursive: true });
    await copyFile(asset, target);
  }

  await copyFile("manifest.json", path.join(stage, "manifest.json"));
  await rm("dist", { recursive: true, force: true });
  await rename(stage, "dist");
  console.log("Built dist/ successfully");
} finally {
  await rm(stage, { recursive: true, force: true });
}
