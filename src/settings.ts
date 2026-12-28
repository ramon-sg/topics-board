/** @file The settings the page may change, checked by hand. The rest belong to the Mac. */
import {
  MAX_SLOTS,
  PERMISSIONS,
  repoKey,
  TERMINALS,
  type Config,
  type ConfigChange,
} from "./config.js";
import { HttpError, STATUS } from "./http.js";
import { isObject } from "./json.js";
import { messages } from "./messages.js";

const { expected, server } = messages;

/**
 * The error for a setting that is wrong.
 * @param field - Its name.
 * @param wanted - What it should be.
 * @returns It.
 */
function refusal(field: string, wanted: string): HttpError {
  return new HttpError(STATUS.badRequest, server.badSetting(field, wanted));
}

/**
 * Reads the permissions of some repos.
 * @param value - What came: an object by `owner/name`.
 * @param config - The settings now: only its repos are known.
 * @returns Them.
 * @throws HttpError if one is not known or its value is wrong.
 */
function permissionsOf(
  value: unknown,
  config: Config,
): NonNullable<ConfigChange["permissions"]> {
  if (!isObject(value)) throw refusal("permissions", expected.object);

  return Object.fromEntries(
    Object.entries(value).map(([repo, written]) => {
      const key = repoKey(config.repos, repo);
      if (key === undefined) {
        throw new HttpError(STATUS.notFound, messages.config.unknownRepo(repo));
      }

      const found = PERMISSIONS.find((known) => known === written);
      if (found === undefined) {
        throw refusal(`permissions.${key}`, expected.oneOf(PERMISSIONS));
      }

      return [key, found];
    }),
  );
}

/**
 * Reads what the page asks to change.
 * @param body - What came.
 * @param config - The settings now.
 * @param isLocal - Whether it comes from this computer: only there can a repo be set free.
 * @returns What to write in the file.
 * @throws HttpError if anything in it is wrong or may not be changed: nothing is then.
 * @example changeOf({ slots: 4 }, config, true) // { slots: 4 }
 */
export function changeOf(
  body: unknown,
  config: Config,
  isLocal: boolean,
): ConfigChange {
  if (!isObject(body) || Object.keys(body).length === 0) {
    throw new HttpError(STATUS.badRequest, server.noChange);
  }

  const change: ConfigChange = {};
  for (const [field, value] of Object.entries(body)) {
    if (field === "slots") {
      if (
        typeof value !== "number" ||
        !Number.isInteger(value) ||
        value < 1 ||
        value > MAX_SLOTS
      ) {
        throw refusal(field, expected.integer(1, MAX_SLOTS));
      }

      change.slots = value;
    } else if (field === "terminal") {
      const found = TERMINALS.find((known) => known === value);
      if (found === undefined) throw refusal(field, expected.oneOf(TERMINALS));
      change.terminal = found;
    } else if (field === "permissions") {
      change.permissions = permissionsOf(value, config);
    } else {
      throw new HttpError(STATUS.badRequest, server.unknownSetting(field));
    }
  }

  if (!isLocal && Object.values(change.permissions ?? {}).includes("free")) {
    throw new HttpError(STATUS.forbidden, server.freeFromMac);
  }

  return change;
}
