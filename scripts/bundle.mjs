/**
 * @file Makes what the package publishes: the program and the page. The modules of the page
 * also go one by one to `dist/web`, for the tests.
 */
import {
  copyFileSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const PAGE = join(ROOT, "web");
const OUT = join(ROOT, "bundle", "web");

const { version } = JSON.parse(
  readFileSync(join(ROOT, "package.json"), "utf8"),
);

const files = readdirSync(PAGE);
const modules = files.filter((name) => name.endsWith(".ts"));
const copied = files.filter((name) =>
  /\.(?:html|css|webmanifest|svg|png|woff2|txt)$/u.test(name),
);

rmSync(join(ROOT, "bundle"), { recursive: true, force: true });
rmSync(join(ROOT, "dist", "web"), { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
for (const name of copied) copyFileSync(join(PAGE, name), join(OUT, name));

await Promise.all([
  build({
    absWorkingDir: ROOT,
    entryPoints: ["src/cli.ts"],
    outfile: "bundle/cli.js",
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node20",
  }),
  build({
    absWorkingDir: ROOT,
    entryPoints: ["web/app.ts"],
    outfile: "bundle/web/app.js",
    // NOTE: the page compares it with the one of the panel that answers.
    define: { PAGE_VERSION: JSON.stringify(version) },
    bundle: true,
    minify: true,
    format: "iife",
    target: "safari16.4",
  }),
  build({
    absWorkingDir: ROOT,
    entryPoints: modules.map((name) => `web/${name}`),
    outdir: "dist/web",
    format: "esm",
    target: "node20",
  }),
]);

// NOTE: `tsc` leaves the modules of `src` right in `dist`, beside this folder.
for (const name of readdirSync(join(ROOT, "dist", "web"))) {
  const file = join(ROOT, "dist", "web", name);
  const text = readFileSync(file, "utf8");
  writeFileSync(file, text.replaceAll('from "../src/', 'from "../'));
}
