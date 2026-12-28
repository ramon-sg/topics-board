// A false `launchctl` that starts what the plist says with a bare environment, as the real one,
// and stops it: no test installs anything in this computer.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const PROGRAM = `
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
const [state, log, home, ...args] = process.argv.slice(2);
appendFileSync(log, args.join(" ") + "\\n");
const [what, target, plist] = args;
const label = "com.ramon-sg.topics-board";
const loaded = existsSync(state) ? JSON.parse(readFileSync(state, "utf8")) : null;
const isAlive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const unknown = () => { console.error("Could not find service"); process.exit(113); };
if (what === "print") {
  if (target !== "gui/501/" + label) process.exit(64);
  if (loaded === null) unknown();
  const running = isAlive(loaded.pid);
  console.log([
    target + " = {",
    "\\tpath = " + loaded.plist,
    "\\tstate = " + (running ? "running" : "not running"),
    ...(running ? ["\\tpid = " + loaded.pid] : []),
    "\\tlast exit code = " + (running ? "(never exited)" : "1"),
    "}",
  ].join("\\n"));
} else if (what === "bootstrap") {
  if (loaded !== null || target !== "gui/501") {
    console.error("Bootstrap failed: 5: Input/output error");
    process.exit(5);
  }
  const text = readFileSync(plist, "utf8").replaceAll("&amp;", "&");
  const list = /<key>ProgramArguments<\\/key>\\s*<array>([^]*?)<\\/array>/.exec(text)[1];
  const [file, ...rest] = [...list.matchAll(/<string>(.*?)<\\/string>/g)].map((one) => one[1]);
  const value = (key) => new RegExp("<key>" + key + "</key>\\\\s*<string>(.*?)</string>").exec(text)[1];
  const given = /<key>EnvironmentVariables<\\/key>\\s*<dict>([^]*?)<\\/dict>/.exec(text)[1];
  const variables = Object.fromEntries(
    [...given.matchAll(/<key>(.*?)<\\/key>\\s*<string>(.*?)<\\/string>/g)].map((one) => [one[1], one[2]]),
  );
  const out = openSync(value("StandardOutPath"), "a");
  const child = spawn(file, rest, {
    cwd: "/",
    detached: true,
    env: { HOME: home, ...variables, XPC_SERVICE_NAME: label },
    stdio: ["ignore", out, out],
  });
  child.unref();
  writeFileSync(state, JSON.stringify({ plist, pid: child.pid }));
} else if (what === "bootout") {
  if (loaded === null) unknown();
  if (isAlive(loaded.pid)) process.kill(loaded.pid, "SIGTERM");
  while (isAlive(loaded.pid)) await new Promise((resolve) => setTimeout(resolve, 20));
  rmSync(state);
} else process.exit(64);
`;

/** Puts it among the programs of a `mac`. */
export function launchctl(s) {
  const state = join(s.tmp, "launchctl-state.json");
  const log = join(s.tmp, "launchctl-calls.log");
  writeFileSync(join(s.tmp, "launchctl.mjs"), PROGRAM);
  s.script(
    "launchctl",
    `exec "${process.execPath}" "${join(s.tmp, "launchctl.mjs")}" "${state}" "${log}" "${join(s.tmp, "home")}" "$@"`,
  );
  const loaded = () =>
    existsSync(state) ? JSON.parse(readFileSync(state, "utf8")) : null;
  return {
    loaded,
    /** Ends what it started; to be called before its folder goes away. */
    end: () => {
      const pid = loaded()?.pid;
      try {
        if (pid) process.kill(pid, "SIGKILL");
      } catch {
        // NOTE: it had ended.
      }
    },
    load: (data) => writeFileSync(state, JSON.stringify(data)),
    calls: () =>
      existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : [],
    /** The calls that change something. */
    changes: () =>
      (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : [])
        .filter((call) => !call.startsWith("print "))
        .map((call) => call.split(" ")[0]),
  };
}
