/** @file The ports where the panel published itself, written down to know they are its own. */
import { readKept, writeKept } from "./kept-file.js";

const FOLDER = "link";
const FILE = "ports.json";

/**
 * Where to keep them: always in the same place, whatever `XDG_CACHE_HOME` says, as the
 * service and a terminal may not have the same one.
 * @param env - It.
 * @returns It, without that variable.
 */
function withoutXdg(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return { ...env, XDG_CACHE_HOME: undefined };
}

/**
 * The ports the panel published and did not take away.
 * @param env - It says where they are written.
 * @returns Them.
 * @example notedPorts(process.env) // [4790]
 */
export function notedPorts(env: NodeJS.ProcessEnv): number[] {
  const data = readKept(withoutXdg(env), FOLDER, FILE);

  return Array.isArray(data)
    ? data.filter((port): port is number => Number.isInteger(port))
    : [];
}

/**
 * Writes down whether the panel has a port published by itself.
 * @param port - It.
 * @param isPublished - Whether it is now.
 * @param env - It says where to write it.
 * @example notePort(4790, true, process.env)
 */
export function notePort(
  port: number,
  isPublished: boolean,
  env: NodeJS.ProcessEnv,
): void {
  const before = notedPorts(env);
  if (before.includes(port) === isPublished) return;
  const others = before.filter((one) => one !== port);
  // NOTE: if it cannot be written, that port will be told and not taken away.
  writeKept(
    withoutXdg(env),
    FOLDER,
    FILE,
    isPublished ? [...others, port] : others,
  );
}
