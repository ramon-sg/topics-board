/** @file Whether the panel answers in a port of this computer. */
import { connect } from "node:net";
import { isObject } from "./json.js";

/** How long an answer is waited for. */
const WAIT_MS = 2000;

/**
 * Asks the panel for its version.
 * @param port - Where.
 * @returns It; null if no panel answers there.
 * @example await healthOf(4780) // "0.1.0"
 */
export async function healthOf(port: number): Promise<string | null> {
  try {
    const answer = await fetch(`http://127.0.0.1:${port}/api/health`, {
      headers: { Connection: "close" },
      redirect: "error",
      signal: AbortSignal.timeout(WAIT_MS),
    });

    const data: unknown = await answer.json();

    return isObject(data) &&
      data.ok === true &&
      typeof data.version === "string"
      ? data.version
      : null;
  } catch {
    return null;
  }
}

/**
 * Whether something listens in a port of this computer, be it the panel or not.
 * @param port - It.
 * @returns True if so.
 * @example await isTaken(4780) // false
 */
export async function isTaken(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ port, host: "127.0.0.1" });
    /**
     * Gives the answer; only the first one counts.
     * @param taken - It.
     */
    const end = (taken: boolean): void => {
      socket.destroy();
      resolve(taken);
    };

    socket.setTimeout(WAIT_MS, () => end(true));
    socket.once("connect", () => end(true));
    socket.once("error", () => end(false));
  });
}
