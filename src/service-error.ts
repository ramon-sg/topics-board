/** @file What the user is told when installing or removing the service fails. */
import { ConfigError } from "./config.js";
import { PackageError } from "./files.js";
import { ServiceError } from "./launchctl.js";
import { messages } from "./messages.js";

const texts = messages.service;

/** What each code of the system means for the user. */
const REASONS: Partial<Record<string, string>> = {
  EACCES: texts.noPermission,
  EPERM: texts.noPermission,
  EROFS: texts.noPermission,
  ENOSPC: texts.noSpace,
};

/**
 * The text for something that failed.
 * @param error - What was thrown.
 * @returns It, for the user; null if nobody expects it.
 * @example textOf(new ServiceError("No.")) // "No."
 */
export function textOf(error: unknown): string | null {
  if (
    error instanceof ServiceError ||
    error instanceof ConfigError ||
    error instanceof PackageError
  ) {
    return error.message;
  }

  const {
    syscall,
    code = "",
    path = "",
  } = (error ?? {}) as NodeJS.ErrnoException;

  return syscall === undefined
    ? null
    : texts.disk(path, REASONS[code] ?? texts.noReason);
}
