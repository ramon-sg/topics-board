/** @file Where the window goes: where it was, if that can still be seen. */

/** A place on the screen, or a display. */
export interface Place {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The smallest the window can be: a phone. */
export const SMALLEST = { width: 390, height: 600 };

/** The size of the first time. */
const FIRST = { width: 1200, height: 820 };

/** How much of the bar has to be on a display to take the window by it. */
const REACH = { width: 120, height: 28 };

/**
 * Reads a place that was saved.
 * @param text - The file.
 * @returns It, not smaller than the window can be; null if the file does not have one.
 * @example savedPlace('{"x":0,"y":0,"width":900,"height":700}')
 */
export function savedPlace(text: string): Place | null {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }

  const { x, y, width, height } = (data ?? {}) as Record<string, unknown>;
  const numbers = [x, y, width, height].filter(
    (one): one is number => typeof one === "number" && Number.isFinite(one),
  );

  const [left, top, wide, tall] = numbers;
  if (
    left === undefined ||
    top === undefined ||
    wide === undefined ||
    tall === undefined
  ) {
    return null;
  }

  return {
    x: Math.round(left),
    y: Math.round(top),
    width: Math.max(SMALLEST.width, Math.round(wide)),
    height: Math.max(SMALLEST.height, Math.round(tall)),
  };
}

/**
 * Whether the bar of a window can be reached on a display.
 * @param place - The window.
 * @param area - The part of the display that windows can use.
 * @returns False if too little of it shows.
 */
function isReachable(place: Place, area: Place): boolean {
  const left = Math.max(place.x, area.x);
  const right = Math.min(place.x + place.width, area.x + area.width);

  return (
    right - left >= REACH.width &&
    place.y >= area.y &&
    place.y + REACH.height <= area.y + area.height
  );
}

/**
 * Where the window goes.
 * @param saved - Where it was; null the first time.
 * @param areas - What windows can use of each display, first the main one.
 * @returns That same place if it can be reached. If not, the middle of the main display, with
 *   the size it had if it fits.
 * @example placeOf(null, [{ x: 0, y: 25, width: 1440, height: 875 }])
 */
export function placeOf(
  saved: Place | null,
  areas: readonly [Place, ...Place[]],
): Place {
  if (saved !== null && areas.some((area) => isReachable(saved, area))) {
    return saved;
  }

  const [main] = areas;
  const width = Math.min((saved ?? FIRST).width, main.width);
  const height = Math.min((saved ?? FIRST).height, main.height);

  return {
    x: main.x + Math.round((main.width - width) / 2),
    y: main.y + Math.round((main.height - height) / 2),
    width,
    height,
  };
}
