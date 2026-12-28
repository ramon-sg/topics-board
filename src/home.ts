/** @file Hides where the home folder is from what leaves the server. */

/**
 * Shows the home folder as `~` in every text of some data.
 * @param data - Anything that can be written as JSON.
 * @param home - The path of that folder.
 * @returns A copy without it.
 * @example withoutHome({ text: "/home/ana/x" }, "/home/ana") // { text: "~/x" }
 */
export function withoutHome<T>(data: T, home: string): T {
  const path = home.replace(/\/+$/u, "");
  if (path === "") return data;
  const literal = path.replaceAll(/[$()*+.?[\\\]^{|}]/gu, String.raw`\$&`);
  // NOTE: `/home/anabel` is not in `/home/ana`.
  const whole = new RegExp(String.raw`(?<![\w.-])${literal}(?![\w-])`, "gu");

  return JSON.parse(JSON.stringify(data), (_key, value: unknown) =>
    typeof value === "string" ? value.replaceAll(whole, "~") : value,
  ) as T;
}
