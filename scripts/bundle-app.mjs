/**
 * @file Adds the Mac app to what the package publishes, as sources for `topics-board app
 * install`: its program in one file, its page and its icon. Its modules that do not need
 * Electron also go to `dist/app`, for the tests.
 */
import { copyFileSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const APP = join(ROOT, "app");
const OUT = join(ROOT, "bundle", "app");

rmSync(OUT, { recursive: true, force: true });
rmSync(join(ROOT, "dist", "app"), { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
for (const name of [
  "offline.html",
  "offline.css",
  "icon.icns",
  "build.mjs",
  "build-lock.json",
]) {
  copyFileSync(join(APP, name), join(OUT, name));
}

await Promise.all([
  build({
    absWorkingDir: ROOT,
    entryPoints: ["app/main.ts"],
    outfile: "bundle/app/main.cjs",
    bundle: true,
    external: ["electron"],
    platform: "node",
    format: "cjs",
    target: "node24",
  }),
  build({
    absWorkingDir: ROOT,
    entryPoints: ["links", "offline", "place", "service", "stage", "watch"].map(
      (name) => `app/${name}.ts`,
    ),
    outdir: "dist/app",
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node20",
  }),
]);
