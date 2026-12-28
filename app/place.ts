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
 * How much of a window is on a display.
 * @param place - The window.
 * @param area - The part of the display that windows can use.
 * @returns It, as an area.
 */
function overlap(place: Place, area: Place): number {
  const wide =
    Math.min(place.x + place.width, area.x + area.width) -
    Math.max(place.x, area.x);

  const tall =
    Math.min(place.y + place.height, area.y + area.height) -
    Math.max(place.y, area.y);

  return Math.max(0, wide) * Math.max(0, tall);
}

/**
 * Where the window goes.
 * @param saved - Where it was; null the first time.
 * @param areas - What windows can use of each display, first the main one.
 * @returns That same place if it can be reached, not larger than the display that has most of
 *   it. If not, the middle of the main display, with the size it had if it fits.
 * @example placeOf(null, [{ x: 0, y: 25, width: 1440, height: 875 }])
 */
export function placeOf(
  saved: Place | null,
  areas: readonly [Place, ...Place[]],
): Place {
  const [main] = areas;
  if (saved !== null && areas.some((area) => isReachable(saved, area))) {
    const holder = areas.reduce((best, area) =>
      overlap(saved, area) > overlap(saved, best) ? area : best,
    );

    return {
      x: saved.width > holder.width ? holder.x : saved.x,
      y: saved.height > holder.height ? holder.y : saved.y,
      width: Math.min(saved.width, holder.width),
      height: Math.min(saved.height, holder.height),
    };
  }

  const width = Math.min((saved ?? FIRST).width, main.width);
  const height = Math.min((saved ?? FIRST).height, main.height);

  return {
    x: main.x + Math.round((main.width - width) / 2),
    y: main.y + Math.round((main.height - height) / 2),
    width,
    height,
  };
}
