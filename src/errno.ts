/** @file What an error of the system means, in the words of the user. */
import { messages } from "./messages.js";

const texts = messages.system;

const REASONS: Partial<Record<string, string>> = {
  EACCES: texts.noPermission,
  EPERM: texts.noPermission,
  EROFS: texts.noPermission,
  ENOSPC: texts.noSpace,
  EISDIR: texts.isFolder,
  ENOTDIR: texts.notFolder,
  ELOOP: texts.loop,
};

/**
 * Why the system did not do something.
 * @param error - What was thrown.
 * @returns It, without the words of the system.
 * @example reasonOf({ code: "ENOSPC" }) // "no queda espacio en el disco"
 */
export function reasonOf(error: unknown): string {
  const { code = "" } = (error ?? {}) as NodeJS.ErrnoException;

  return REASONS[code] ?? texts.noReason;
}
