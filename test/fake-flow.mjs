// A false `npm` and `bun` that install a false `issue-flow`, without network.
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { programsOf } from "../dist/programs.js";

// Logs where and with what it runs; `install.sh` says what it does.
const INSTALLER = (tmp) => `#!/bin/sh
printf '%s\\n' "$(basename "$0")" "$PWD" "$@" --end >> "${tmp}/installs.txt"
for last; do :; done
command -v node > "${tmp}/node.txt"
. "${tmp}/install.sh"
`;

// Runs what it is given with the real one, and installs with the false one.
const RUNTIME = (tmp) => `#!/bin/sh
if [ "$1" != add ]; then exec "${process.execPath}" "$@"; fi
${INSTALLER(tmp).replace("#!/bin/sh\n", "")}`;

const INSTALL = (tmp) => `
to=node_modules/@ramon-sg/issue-flow
mkdir -p $to/bundle
printf '{"type":"module","version":"%s"}' "\${last##*@}" > $to/package.json
cp "${tmp}/cli.js" $to/bundle/cli.js
`;

// Writes its arguments in the repo and then runs the `answer.sh` that is there.
const CLI = `
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
writeFileSync("args.txt", JSON.stringify([import.meta.url, ...process.argv.slice(2)]));
process.exitCode = spawnSync("sh", ["./answer.sh"], { stdio: "inherit" }).status;
`;

// NOTE: a program that was just told to end may still be writing there. The `maxRetries` of
// `rmSync` is not enough: in Node 20 it does not look again for what appeared meanwhile.
async function removeFolder(folder) {
  const limit = Date.now() + 10_000;
  for (;;) {
    try {
      return rmSync(folder, { recursive: true, force: true });
    } catch (error) {
      if (error.code !== "ENOTEMPTY" || Date.now() > limit) throw error;
      await sleep(50);
    }
  }
}

export function sandbox(context) {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), "topics-board-flow-")));
  context.after(() => removeFolder(tmp));
  const bin = join(tmp, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "npm"), INSTALLER(tmp), { mode: 0o755 });
  for (const name of ["node", "bun"]) {
    writeFileSync(join(bin, name), RUNTIME(tmp), { mode: 0o755 });
  }
  writeFileSync(join(tmp, "install.sh"), INSTALL(tmp));
  writeFileSync(join(tmp, "cli.js"), CLI);
  const log = join(tmp, "installs.txt");
  const programsWith = (
    runtime = { file: join(bin, "node"), isBun: false },
    path = `${bin}:/usr/bin:/bin`,
  ) =>
    programsOf(
      {
        HOME: join(tmp, "home"),
        XDG_CACHE_HOME: join(tmp, "cache"),
        PATH: path,
        // NOTE: with these, nothing would start.
        NODE_OPTIONS: "--require=/nowhere/evil.js",
        BUN_OPTIONS: "--preload=/nowhere/evil.js",
      },
      runtime,
    );
  return {
    tmp,
    cache: join(tmp, "cache", "topics-board", "issue-flow"),
    bin,
    programs: programsWith(),
    programsWith,
    /** The `node` an installer would find. */
    nodeOfInstaller: () => readFileSync(join(tmp, "node.txt"), "utf8").trim(),
    onInstall: (script) => writeFileSync(join(tmp, "install.sh"), script),
    normalInstall: INSTALL(tmp),
    /** Each install: the program, its folder and its arguments. */
    installs: () =>
      existsSync(log)
        ? readFileSync(log, "utf8")
            .split("\n--end\n")
            .filter(Boolean)
            .map((one) => one.split("\n"))
        : [],
    repo(name, answer, runner = {}) {
      const path = join(tmp, name);
      mkdirSync(join(path, ".agents"), { recursive: true });
      mkdirSync(join(path, "docs", "topics"), { recursive: true });
      writeFileSync(join(path, "answer.json"), answer);
      writeFileSync(join(path, "answer.sh"), "cat answer.json\n");
      const data = {
        runner: "bun",
        tools: { "@ramon-sg/issue-flow": "0.10.0" },
        ...runner,
      };
      writeFileSync(join(path, ".agents/runner.json"), JSON.stringify(data));
      return path;
    },
  };
}
