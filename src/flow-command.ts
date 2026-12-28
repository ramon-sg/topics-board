/** @file The command of an `issue-flow` that starts work, as `ps` shows it. */

/** What an `issue-flow` starts: a topic, or the issue of one. */
export interface Started {
  what: "topic" | "issue";
  /** The id of the topic or the number of the issue; null if it cannot be told for sure. */
  name: string | null;
}

/**
 * The command: node or bun, the flags the panel gives, the program by its path in a package
 * and the order. The path may have spaces, but none before a `/`: that would be another
 * argument.
 */
const COMMAND =
  /^(?:\/(?:(?! \/).)*\/)?(?:node|bun)(?: --(?:config|env-file)=(?:(?! \/| --).)*)* \/(?:(?! \/).)*\/node_modules\/(?:@ramon-sg\/issue-flow\/bundle\/cli\.js|\.bin\/issue-flow) (?<order>topics|issue) start(?<rest>(?: .*)?)$/u;

/** The flags of `issue-flow` whose value is the next argument. */
const WITH_VALUE = ["--resume", "--repo", "-R", "--lang", "--namer"];

/**
 * What a process starts, if it is an `issue-flow` that does.
 * @param command - Its whole command.
 * @returns It; null if it is anything else.
 * @example startedBy("node /x/node_modules/.bin/issue-flow issue start --free 7")?.name // "7"
 */
export function startedBy(command: string): Started | null {
  const { order, rest = "" } = COMMAND.exec(command)?.groups ?? {};
  if (order === undefined) return null;
  const args = rest.split(" ").filter((arg) => arg !== "");
  const names = args.filter(
    (arg, index) =>
      !arg.startsWith("-") && !WITH_VALUE.includes(args[index - 1] ?? ""),
  );

  const [name = null] = names.length === 1 ? names : [];

  return { what: order === "topics" ? "topic" : "issue", name };
}
