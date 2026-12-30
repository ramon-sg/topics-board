// A false `cmux`, `open` and `gh`, which only write what they were asked and answer from a
// file: no test opens a real terminal.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { sandbox } from "./fake-flow.mjs";

const CMUX = `
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
const [state, log, ...all] = process.argv.slice(2);
const args = all.filter((one) => one !== "--json");
const data = JSON.parse(readFileSync(state, "utf8"));
appendFileSync(log, JSON.stringify({ args, quiet: process.env.CMUX_QUIET }) + "\\n");
const save = () => writeFileSync(state, JSON.stringify(data));
const say = (value) => console.log(JSON.stringify(value));
const option = (name) => args[args.indexOf(name) + 1];
const hang = () => setTimeout(() => {}, 60_000);
const what = args.slice(0, 2).join(" ");
if (data.silent) hang();
else if (what === "ping") console.log("PONG");
else if (what === "list-windows") say([{ id: "W1" }, { id: "W2" }]);
else if (what === "workspace list") {
  if (data.created && data.mode === "silent-after") hang();
  else say({ workspaces: data.workspaces.filter((one) => one.window === option("--window")) });
}
else if (what === "workspace-group list") say({ groups: data.groups });
else if (what === "workspace-group create") {
  const group = { ref: "workspace_group:9", name: option("--name") };
  data.groups.push(group);
  save();
  say({ group });
} else if (what === "workspace create") {
  if (data.mode === "rejected") {
    console.error(data.says ?? "Error: invalid_params");
    process.exit(1);
  }
  data.created = true;
  if (data.mode !== "lost") {
    data.workspaces.push({
      ref: "workspace:" + (data.workspaces.length + 50),
      title: option("--name"),
      current_directory: option("--cwd"),
      window: "W1",
    });
  }
  save();
  if (data.mode) { console.error("Error: Command timed out"); process.exit(1); }
} else if (what === "workspace close") {
  if (data.running) { console.error("Error: confirmation_required"); process.exit(1); }
  data.workspaces = data.workspaces.filter((one) => one.ref !== args[2]);
  save();
  if (data.mode === "slow-close") { console.error("Error: Command timed out"); process.exit(1); }
} else process.exit(3);
`;

/** Short waits, so a test does not take as long as a real failure. */
export const TIMES = {
  pingMs: 10_000,
  commandMs: 10_000,
  lookMs: 300,
  closeMs: 300,
  pollMs: 50,
  exitMs: 2000,
};

/** For a cmux that never answers. */
export const SILENT = { ...TIMES, pingMs: 500, commandMs: 500 };

export function mac(context) {
  const flow = sandbox(context);
  const { tmp, bin } = flow;
  const file = (name) => join(tmp, name);
  const script = (name, body) =>
    writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });

  writeFileSync(file("cmux.mjs"), CMUX);
  script(
    "cmux",
    `exec "${process.execPath}" "${file("cmux.mjs")}" "${file("cmux.json")}" "${file("cmux.log")}" "$@"`,
  );
  script("open", `printf '%s\\n' "$@" >> "${file("open.log")}"`);
  script("gh", "exit 1");

  const setCmux = (data = {}) =>
    writeFileSync(
      file("cmux.json"),
      JSON.stringify({ workspaces: [], groups: [], ...data }),
    );
  setCmux();

  const git = execFileSync("sh", ["-c", "command -v git"], {
    encoding: "utf8",
  }).trim();
  const paths = {
    git,
    ...Object.fromEntries(
      ["cmux", "open", "gh", "npm"].map((name) => [name, join(bin, name)]),
    ),
  };
  // NOTE: only these are found, never the real ones of this computer.
  const programsWithout = (...missing) => ({
    ...flow.programs,
    find: (name) => (missing.includes(name) ? null : (paths[name] ?? null)),
  });
  const lines = (name) =>
    existsSync(file(name))
      ? readFileSync(file(name), "utf8").split("\n").filter(Boolean)
      : [];

  return {
    ...flow,
    script,
    setCmux,
    programs: programsWithout(),
    programsWithout,
    cmuxState: () => JSON.parse(readFileSync(file("cmux.json"), "utf8")),
    cmuxCalls: (what) =>
      lines("cmux.log")
        .map((line) => JSON.parse(line))
        .filter(({ args }) => args.slice(0, 2).join(" ") === what),
    opened: () => lines("open.log"),
  };
}

const CONFIG = {
  slots: 10,
  port: 4999,
  terminal: "auto",
  tailscale: false,
  startAtLogin: false,
  repos: {},
  repoProblems: {},
};

export const config = (more = {}) => ({
  ...CONFIG,
  names: Object.keys(more.repos ?? {}),
  current: null,
  ...more,
});

export const pr = (more = {}) => ({
  number: 8,
  url: "https://github.com/acme/widgets/pull/8",
  state: "OPEN",
  draft: false,
  attention: null,
  branch: "feat/list",
  updatedAt: "2027-01-10T10:00:00Z",
  mergedAt: null,
  ...more,
});

export const topic = (id, state = "free", more = {}) => ({
  id,
  group: "shop",
  title: `Tema ${id}`,
  summary: "",
  repo: "acme/widgets",
  doneWhen: "",
  state,
  issue: ["free", "blocked", "unread"].includes(state)
    ? null
    : {
        number: 7,
        url: "https://github.com/acme/widgets/issues/7",
        labels: ["topic"],
      },
  prs: [],
  waitingFor: [],
  unblocks: [],
  ...more,
});

/** What was read of `acme/widgets` and of this computer. */
export const input = (topics, more = {}) => ({
  repos: [
    {
      repo: "acme/widgets",
      dataVersion: 3,
      groups: [
        {
          id: "shop",
          title: "Tienda",
          goal: "",
          outOfScope: "",
          order: "",
          guidelines: {
            prioritize: "",
            sources: "",
            neverConcede: "",
            stopAndAsk: "",
          },
        },
      ],
      topics,
      concessions: [],
      pendingStubs: [],
      problems: 0,
      rejected: [],
      warnings: 0,
    },
  ],
  sessions: [],
  worktrees: {},
  workspaces: [],
  starting: new Set(),
  config: config(),
  now: new Date("2027-01-10T12:00:00Z"),
  home: "/home/ana",
  ...more,
});
