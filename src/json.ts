/** @file Reads values of a JSON that someone else wrote, saying which one is wrong. */

/** A value is not what it should be; the message is where it is, as `topics[1].state`. */
export class ShapeError extends Error {}

/** A name is not valid. What it names can be left out without losing the rest. */
export class NameError extends ShapeError {}

/** Reads a value; `at` is where it is. Throws ShapeError if it is not what it should. */
export type Reader<T> = (value: unknown, at: string) => T;

/**
 * Whether a value of JSON is an object.
 * @param value - Anything parsed.
 * @returns True if it is, and not a list nor null.
 * @example isObject([]) // false
 */
export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Reads an object, whatever its keys.
 * @param value - What is written there.
 * @param at - Where it is.
 * @returns It.
 * @throws ShapeError if it is not one.
 * @example object({}, "topics[0]")
 */
export function object(value: unknown, at: string): Record<string, unknown> {
  if (!isObject(value)) throw new ShapeError(at);

  return value;
}

/**
 * Reads a text.
 * @param value - What is written there.
 * @param at - Where it is.
 * @returns It.
 * @throws ShapeError if it is not one.
 * @example text("La lista", "topics[0].title")
 */
export function text(value: unknown, at: string): string {
  if (typeof value !== "string") throw new ShapeError(at);

  return value;
}

/**
 * Reads a whole number that is not negative.
 * @param value - What is written there.
 * @param at - Where it is.
 * @returns It.
 * @throws ShapeError if it is not one.
 * @example count(7, "topics[0].issue.number")
 */
export function count(value: unknown, at: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    throw new ShapeError(at);
  }

  return value;
}

/**
 * Reads true or false.
 * @param value - What is written there.
 * @param at - Where it is.
 * @returns It.
 * @throws ShapeError if it is neither.
 * @example flag(true, "concessions[0].due")
 */
export function flag(value: unknown, at: string): boolean {
  if (typeof value !== "boolean") throw new ShapeError(at);

  return value;
}

/**
 * Reads an address of the web. Any other scheme is refused: the page makes links of them.
 * @param value - What is written there.
 * @param at - Where it is.
 * @returns It.
 * @throws ShapeError if it is not one.
 * @example link("https://github.com/acme/widgets/pull/8", "topics[0].prs[0].url")
 */
export function link(value: unknown, at: string): string {
  const url = text(value, at);
  if (!url.startsWith("https://")) throw new ShapeError(at);

  return url;
}

/**
 * Reads a date with its time.
 * @param value - What is written there.
 * @param at - Where it is.
 * @returns It, as written.
 * @throws ShapeError if it is not one.
 * @example moment("2027-01-10T10:00:00Z", "topics[0].prs[0].updatedAt")
 */
export function moment(value: unknown, at: string): string {
  const written = text(value, at);
  if (Number.isNaN(Date.parse(written))) throw new ShapeError(at);

  return written;
}

/**
 * A reader of one of a few words.
 * @param words - Those it may be.
 * @returns The reader.
 * @example oneOf(["open", "paid"])("paid", "status") // "paid"
 */
export function oneOf<T extends string>(words: readonly T[]): Reader<T> {
  return (value, at) => {
    const found = words.find((word) => word === value);
    if (found === undefined) throw new ShapeError(at);

    return found;
  };
}

/**
 * A reader that also takes null.
 * @param read - Reads anything else.
 * @returns The reader.
 * @example orNull(text)(null, "topics[0].group") // null
 */
export function orNull<T>(read: Reader<T>): Reader<T | null> {
  return (value, at) => (value === null ? null : read(value, at));
}

/**
 * A reader of a list.
 * @param read - Reads each item.
 * @returns The reader.
 * @example listOf(text)(["a"], "waitingFor") // ["a"]
 */
export function listOf<T>(read: Reader<T>): Reader<T[]> {
  return (value, at) => {
    if (!Array.isArray(value)) throw new ShapeError(at);

    return value.map((item, index) => read(item, `${at}[${index}]`));
  };
}

/**
 * A reader of a list that leaves out the items with a name that is not valid. Any other
 * thing wrong in them is still an error.
 * @param read - Reads each item.
 * @param rejected - Where to add the place of each name that is not valid.
 * @returns The reader.
 * @example namedListOf(slug, rejected)(["list", "a b"], "ids") // ["list"]
 */
export function namedListOf<T>(
  read: Reader<T>,
  rejected: string[],
): Reader<T[]> {
  return (value, at) =>
    listOf((item, place) => {
      try {
        return [read(item, place)];
      } catch (error) {
        if (!(error instanceof NameError)) throw error;
        rejected.push(error.message);

        return [];
      }
    })(value, at).flat();
}

/**
 * A reader of a text with the form of a name.
 * @param form - What it has to match.
 * @returns The reader.
 * @example nameOf(/^[a-z]+$/u)("list", "topics[0].id") // "list"
 */
export function nameOf(form: RegExp): Reader<string> {
  return (value, at) => {
    const name = text(value, at);
    if (!form.test(name)) throw new NameError(at);

    return name;
  };
}
