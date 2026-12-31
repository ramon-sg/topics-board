/** @file Which repo is seen. */
import { html, withCode, type Html } from "./html.js";
import { texts } from "./texts.js";

/**
 * What is said in the address of a repo that is not in the panel.
 * @returns How to add it.
 */
export function renderMissing(): Html {
  return html`<p>${withCode(texts.repos.missingHelp)}</p>`;
}
