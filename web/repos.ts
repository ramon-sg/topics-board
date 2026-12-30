/** @file Which repo is seen. */
import { nameOfRepo } from "../src/address.js";
import { html, withCode, type Html } from "./html.js";
import { texts } from "./texts.js";

/**
 * The name of the repo that is seen.
 * @param repo - It.
 * @returns It; nothing without one.
 */
export function renderRepo(repo: string | null): Html {
  return html`${repo !== null && html`<span class="repo">${nameOfRepo(repo)}</span>`}`;
}

/**
 * What is said in the address of a repo that is not in the panel.
 * @returns How to add it.
 */
export function renderMissing(): Html {
  return html`<p>${withCode(texts.repos.missingHelp)}</p>`;
}
