import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rename, rm } from "node:fs/promises";
import path from "node:path";

async function collectRelFiles(baseDir, subDir) {
  const fullDir = path.join(baseDir, subDir);
  if (!existsSync(fullDir)) return [];
  const out = [];
  for (const ent of await readdir(fullDir, { withFileTypes: true })) {
    const rel = path.posix.join(subDir, ent.name);
    if (ent.isDirectory()) {
      out.push(...(await collectRelFiles(baseDir, rel)));
    } else {
      out.push(rel);
    }
  }
  return out;
}

const manifest = JSON.parse(await readFile("dist/manifest.json", "utf8"));
const embedPdfModules = await collectRelFiles("dist", "embedpdf");
const embedPdfAssets = await collectRelFiles("dist", "assets/embedpdf");
const ideModules = await collectRelFiles("dist", "ide");
const studioIconAssets = await collectRelFiles("dist", "assets/icons");
const entries = [
  "manifest.json",
  manifest.icon,
  ...(manifest.screenshots ?? []),
  manifest.page?.entry,
  manifest.page?.style,
  manifest.web?.entry,
  manifest.web?.style,
  manifest.backend?.entry,
  ...embedPdfModules,
  ...embedPdfAssets,
  ...ideModules,
  ...studioIconAssets,
].filter(Boolean);

const release = path.resolve("dist-release");
await mkdir(release, { recursive: true });
const stage = await mkdtemp(path.join(release, ".pack-"));
try {
  const name = `${manifest.id}.zip`;
  const archive = path.join(stage, name);
  execFileSync("zip", ["-Xq", archive, ...entries], { cwd: "dist" });
  execFileSync("unzip", ["-tq", archive]);
  await rename(archive, path.join(release, name));
  console.log(`Built dist-release/${name} (${entries.length} entries)`);
} finally {
  await rm(stage, { recursive: true, force: true });
}
