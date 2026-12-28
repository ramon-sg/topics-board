/**
 * @file Makes the Mac app. `topics-board app install` runs it in a temporary folder, beside
 * the packages of build-lock.json. It downloads Electron, which has to match the checksum
 * that its own package brings, and turns off what would let others run code as the app.
 */
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import {
  flipFuses,
  FuseState,
  FuseV1Options,
  FuseVersion,
  getCurrentFuseWire,
} from "@electron/fuses";
import { packager } from "@electron/packager";

const OFF = [
  FuseV1Options.RunAsNode,
  FuseV1Options.EnableNodeOptionsEnvironmentVariable,
  FuseV1Options.EnableNodeCliInspectArguments,
];

const [, , given = "{}"] = process.argv;
const { source, folder, name, id, version, arch } = JSON.parse(given);
const require = createRequire(import.meta.url);
const { version: electronVersion } = require("electron/package.json");

writeFileSync(
  join(source, "package.json"),
  JSON.stringify({ name: id, productName: name, version, main: "main.cjs" }),
);

const [out = ""] = await packager({
  dir: source,
  out: join(folder, "out"),
  tmpdir: join(folder, "tmp"),
  name,
  platform: "darwin",
  arch,
  electronVersion,
  appVersion: version,
  appBundleId: id,
  appCategoryType: "public.app-category.developer-tools",
  icon: join(source, "icon.icns"),
  ignore: [/^\/icon\.icns$/u],
  asar: true,
  prune: false,
  quiet: true,
  download: {
    cacheRoot: join(folder, "electron"),
    checksums: require("electron/checksums.json"),
    downloadOptions: { quiet: true },
  },
});

const app = join(out, `${name}.app`);
await flipFuses(app, {
  version: FuseVersion.V1,
  ...Object.fromEntries(OFF.map((fuse) => [fuse, false])),
});

const wire = await getCurrentFuseWire(app);
if (OFF.some((fuse) => wire[fuse] !== FuseState.DISABLE)) {
  throw new Error("Electron did not take its fuses");
}

const signed = spawnSync(
  "/usr/bin/codesign",
  ["--force", "--deep", "--sign", "-", app],
  { encoding: "utf8" },
);

if (signed.status !== 0) throw new Error(`codesign: ${signed.stderr}`);
process.stdout.write(`${JSON.stringify({ app })}\n`);
