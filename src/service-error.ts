/** @file What the user is told when installing or removing the service fails. */
import { ConfigError } from "./config.js";
import { PackageError } from "./files.js";
import { reasonOf } from "./errno.js";
import { ServiceError } from "./launchctl.js";
import { messages } from "./messages.js";

const texts = messages.service;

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

  const { syscall, path = "" } = (error ?? {}) as NodeJS.ErrnoException;

  return syscall === undefined ? null : texts.disk(path, reasonOf(error));
}
