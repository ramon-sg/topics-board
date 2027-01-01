// A false `tailscale` with its own published ports in a file: no test asks the real one, which
// publishes things of the person.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { STATUS } from "./panel.mjs";

export const HOST = "mac-ana.tail1.ts.net";

/** With HTTPS turned on in the tailnet. */
export const CERTIFIED = { ...STATUS, CertDomains: [HOST] };

const PROGRAM = `
import { appendFileSync, readFileSync, renameSync, writeFileSync } from "node:fs";
const [state, log, ...args] = process.argv.slice(2);
appendFileSync(log, JSON.stringify(args) + "\\n");
const data = JSON.parse(readFileSync(state, "utf8"));
// NOTE: in one step, since a test reads it while the panel publishes.
const save = () => {
  const next = state + "." + process.pid;
  writeFileSync(next, JSON.stringify(data));
  renameSync(next, state);
};
const fail = (text) => { console.error(text); process.exit(1); };
const what = args.join(" ");
const { serve } = data;
const host = data.status.Self?.DNSName?.toLowerCase().replace(/\\.$/, "");
let match;
if (data.down) fail("failed to connect to local Tailscale service; is Tailscale running?");
else if (what === "status --json") console.log(JSON.stringify(data.status));
else if (what === "serve status --json") console.log(JSON.stringify(serve));
else if ((match = /^serve --bg --(https?) (\\d+) (\\d+)$/.exec(what))) {
  const [, scheme, port, to] = match;
  if (data.refuses) fail(data.refuses);
  if (scheme === data.refusesScheme) fail("no certificate");
  const kind = scheme.toUpperCase();
  // NOTE: as the real one: a port does not change of kind.
  if (serve.TCP?.[port] && !serve.TCP[port][kind]) fail("port is already serving another kind");
  if (!data.forgets && scheme !== data.forgetsScheme) {
    (serve.TCP ??= {})[port] = { [kind]: true };
    const web = ((serve.Web ??= {})[host + ":" + port] ??= { Handlers: {} });
    web.Handlers["/"] = { Proxy: "http://127.0.0.1:" + to };
    save();
  }
} else if ((match = /^serve --(https?)=(\\d+) off$/.exec(what))) {
  if (data.keeps) fail("busy");
  match.splice(1, 1);
  if (!serve.TCP?.[match[1]]?.[what.includes("https") ? "HTTPS" : "HTTP"]) fail("error: handler does not exist");
  // NOTE: as the real one: only the name of now, and the port with it.
  if (!serve.Web?.[host + ":" + match[1]]) fail("error: handler does not exist");
  delete serve.TCP[match[1]];
  delete serve.Web[host + ":" + match[1]];
  save();
} else process.exit(9);
`;

/** What the person already publishes, which has to stay as it is. */
export const OTHERS = {
  TCP: { 443: { HTTPS: true } },
  Web: {
    [`${HOST}:443`]: {
      Handlers: { "/notes": { Proxy: "http://127.0.0.1:8790" } },
    },
  },
};

/** What serves an address of this computer in a port. */
export const web = (port, handlers, tcp = { HTTP: true }, host = HOST) => ({
  TCP: { ...OTHERS.TCP, [port]: tcp },
  Web: { ...OTHERS.Web, [`${host}:${port}`]: { Handlers: handlers } },
});

export const to = (port) => ({ "/": { Proxy: `http://127.0.0.1:${port}` } });

/** Puts it among the programs of a `mac`. */
export function tailscale(s) {
  const state = join(s.tmp, "tailscale-state.json");
  const log = join(s.tmp, "tailscale-calls.log");
  writeFileSync(join(s.tmp, "tailscale.mjs"), PROGRAM);
  s.script(
    "tailscale",
    `exec "${process.execPath}" "${join(s.tmp, "tailscale.mjs")}" "${state}" "${log}" "$@"`,
  );
  const read = () => JSON.parse(readFileSync(state, "utf8"));
  const set = (more) => {
    const next = `${state}.${process.pid}`;
    writeFileSync(
      next,
      JSON.stringify({ ...(existsSync(state) ? read() : {}), ...more }),
    );
    renameSync(next, state);
  };
  set({ status: STATUS, serve: OTHERS });
  const calls = () =>
    existsSync(log)
      ? readFileSync(log, "utf8")
          .trim()
          .split("\n")
          .map((one) => JSON.parse(one))
      : [];

  return {
    set,
    serve: () => read().serve,
    calls,
    /** The calls that change something. */
    changes: () =>
      calls()
        .map((args) => args.join(" "))
        .filter((call) => !call.endsWith("status --json")),
    programs: {
      ...s.programs,
      find: (name) =>
        name === "tailscale" ? join(s.bin, name) : s.programs.find(name),
    },
  };
}
