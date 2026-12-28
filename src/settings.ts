/**
 * @file The settings the page may change, checked by hand. The permissions of a repo are not
 * among them: a program that only reaches the panel could free itself of asking. Those are
 * written by hand in `board.json`; the rest belong to the Mac too.
 */
import { MAX_SLOTS, TERMINALS, type Settings } from "./config.js";
import { HttpError, STATUS } from "./http.js";
import { isObject } from "./json.js";
import { messages } from "./messages.js";

const { expected, server } = messages;

/** What the page may change. */
export type PageChange = Partial<Pick<Settings, "slots" | "terminal">>;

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
 * Reads what the page asks to change.
 * @param body - What came.
 * @returns What to write in the file.
 * @throws HttpError if anything in it is wrong or may not be changed: nothing is then.
 * @example changeOf({ slots: 4 }) // { slots: 4 }
 */
export function changeOf(body: unknown): PageChange {
  if (!isObject(body) || Object.keys(body).length === 0) {
    throw new HttpError(STATUS.badRequest, server.noChange);
  }

  const change: PageChange = {};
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
    } else {
      throw new HttpError(STATUS.badRequest, server.unknownSetting(field));
    }
  }

  return change;
}
