/** @file Which repo is seen, and how to go to another. */
import { html, withCode, type Html } from "./html.js";
import type { View } from "./state.js";
import { texts } from "./texts.js";

/** The arrow of what opens a sheet to choose. */
export const ARROW = html`<svg viewBox="0 0 24 24" aria-hidden="true">
  <path d="m6 9 6 6 6-6" />
</svg>`;

/**
 * The name of the repo that is seen: with more than one, the button to go to another.
 * @param view - What the page shows.
 * @returns It; nothing without a repo.
 */
export function renderRepo(view: View): Html {
  const { repos, repo } = view;
  const own = repos.find((one) => one.repo === repo);
  if (own === undefined) return html``;
  if (repos.length === 1) return html`<span class="repo">${own.name}</span>`;

  return html`<button
    type="button"
    class="repo"
    data-do="repos"
    aria-haspopup="dialog"
    aria-label="${texts.repos.change(own.name)}"
  >
    ${own.name}${ARROW}
  </button>`;
}

/**
 * The buttons that go to each repo.
 * @param view - What the page shows.
 * @returns Them, with how many topics wait in each one.
 */
export function renderRepoLinks(view: View): Html {
  const { waiting } = texts.groups;

  return html`${view.repos.map(
    ({ repo, name, path, yours }) =>
      html`<button
        type="button"
        class="g"
        data-do="repo"
        data-on="${path}"
        aria-pressed="${String(repo === view.repo)}"
      >
        <strong>${name}</strong
        ><span>${yours > 0 ? waiting(yours) : texts.top.nothing}</span>
      </button>`,
  )}`;
}

/**
 * What is said in the address of a repo that is not in the panel.
 * @param view - What the page shows.
 * @returns It, with those that are.
 */
export function renderMissing(view: View): Html {
  return html`<p>${withCode(texts.repos.missingHelp)}</p>
    ${renderRepoLinks(view)}`;
}
