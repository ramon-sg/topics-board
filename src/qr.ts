/** @file Draws the QR of an address in a terminal. */
import { encode } from "uqr";

/*! @license
The QR encoder in this file is uqr <https://github.com/unjs/uqr>:

MIT License

Copyright (c) Project Nayuki
Copyright (c) 2023 Anthony Fu <https://github.com/antfu>

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/

/** The light cells around it, as its standard asks. */
const QUIET = 4;

/** Black over white whatever the colors of the terminal, dark or light. */
const COLORS = "\u001B[38;5;16;48;5;231m";

const RESET = "\u001B[0m";

/**
 * Draws a text as a QR. Each line has two rows of it, since a character is twice as tall as
 * it is wide.
 * @param text - What it says.
 * @returns The lines, with their colors.
 * @example process.stdout.write(qrOf("http://mac.tail1.ts.net:4790"))
 */
export function qrOf(text: string): string {
  const { data } = encode(text, { border: QUIET });
  const lines: string[] = [];
  for (let row = 0; row < data.length; row += 2) {
    const top = data[row] ?? [];
    const bottom = data[row + 1] ?? [];
    const cells = top.map((isDark, column) => {
      if (isDark) return bottom[column] ? "█" : "▀";

      return bottom[column] ? "▄" : " ";
    });

    lines.push(`${COLORS}${cells.join("")}${RESET}`);
  }

  return lines.join("\n");
}
