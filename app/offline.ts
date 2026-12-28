/** @file The app's own page, for when there is no panel to show. It has no script. */
import { texts } from "./texts.js";

/** Why the panel is not shown, and the text of the settings if it is for them. */
export type Trouble =
  | { why: "down" | "starting" | "no-service" | "failed" | "other" }
  | { why: "settings"; text: string };

/** What it may load: its style and its letter, from the app itself. */
export const OFFLINE_POLICY = [
  "default-src 'none'",
  "style-src 'self'",
  "font-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");

const ENTITIES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/**
 * Writes a text so it is shown as it is.
 * @param text - It.
 * @returns It, for HTML.
 */
function escape(text: string): string {
  return text.replaceAll(/["&'<>]/gu, (one) => ENTITIES[one] ?? one);
}

/**
 * Fills the page in.
 * @param template - app/offline.html.
 * @param trouble - What to tell.
 * @returns The page. It has the button only if starting the panel may help.
 * @example offlinePage(template, { why: "down" })
 */
export function offlinePage(template: string, trouble: Trouble): string {
  const { offline } = texts;
  const text =
    trouble.why === "settings" ? trouble.text : offline[trouble.why].text;

  const hasButton = ["down", "no-service", "failed"].includes(trouble.why);
  const parts: Record<string, string> = {
    title: escape(offline[trouble.why].title),
    text: escape(text),
    button: hasButton
      ? `<a class="button" href="topics-board-app://start">${escape(offline.start)}</a>`
      : "",
    retrying: escape(offline.retrying),
  };

  return template.replaceAll(
    /\{\{(\w+)\}\}/gu,
    (_all, name: string) => parts[name] ?? "",
  );
}
