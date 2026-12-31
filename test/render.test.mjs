// Tests of what the page shows, from a board made by the server's own code with made-up data.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildBoard } from "../dist/board.js";
import { html, link, safeLink, withCode } from "../dist/web/html.js";
import {
  renderColumn,
  renderGroups,
  renderHalves,
  renderList,
  renderNav,
  renderNotices,
  renderOffline,
  renderPlans,
  renderTop,
  renderWhy,
} from "../dist/web/render.js";
import { renderMissing } from "../dist/web/repos.js";
import { renderSheet } from "../dist/web/sheets.js";
import { config, input, pr, topic } from "./fake-mac.mjs";

const ATTACK = `<img src=x onerror="alert('1')">`;
const NOW = Date.parse("2027-01-10T12:00:00Z");
const KEY = "acme/widgets:list";
const SESSION = {
  id: "s1",
  cwd: "/w/list",
  remoteId: "session_01",
  waiting: false,
};

const boardOf = (topics, more = {}) => {
  const { patch = (data) => data, ...rest } = more;
  const read = input(topics, rest);
  const board = buildBoard({ ...read, repos: read.repos.map(patch) });
  return {
    ...board,
    refreshing: false,
    settings: { ...config(), repos: undefined, repoProblems: undefined },
    settingsProblem: null,
    link: null,
    version: "1.0.0",
    names: ["acme/widgets"],
    current: null,
    repos: [
      {
        repo: "acme/widgets",
        permissions: "auto",
        readAt: "2027-01-10T11:59:00Z",
        stale: false,
      },
    ],
  };
};

/** HTML without the spaces between its tags. */
const flat = ({ text }) =>
  text.replaceAll(/\s+/gu, " ").replaceAll(/ ?([<>]) ?/gu, "$1");

const viewOf = (board, more = {}) => ({
  board,
  repo: "acme/widgets",
  now: NOW,
  group: null,
  filter: "all",
  offline: false,
  busy: new Map(),
  failures: new Map(),
  allHalves: false,
  ...more,
});

const column = (view, section) =>
  renderColumn(view, section)
    .map(({ content }) => flat(content))
    .join("");

const card = (board, more) => ({
  ...board,
  cards: board.cards.map((one, index) =>
    index === 0 ? { ...one, ...more } : one,
  ),
});

const ready = () =>
  topic("list", "in-progress", { prs: [pr({ attention: "ready" })] });

const decision = (more = {}) => ({
  title: "Una",
  risk: null,
  decidedBy: "el agente",
  source: "la guía",
  discarded: null,
  text: "Se hace así.",
  ...more,
});

const topicSheet = (view, decisions) =>
  flat(renderSheet({ kind: "topic", key: KEY, decisions }, view));

const isText = (text) => {
  assert.doesNotMatch(text, /<img/u);
  assert.match(text, /&#60;img src=x onerror=/u);
};

test("a template writes every value as text", () => {
  // prettier-ignore
  const made = html`<b title="${"`\"'"}">${"<i>&"}</b>${["<", html`<br>`]}${null}${false}${0}`;
  assert.equal(
    made.text,
    `<b title="&#96;&#34;&#39;">&#60;i&#62;&#38;</b>&#60;<br>0`,
  );
  assert.equal(
    withCode("corre `<b>` y <i>").text,
    "corre <code>&#60;b&#62;</code> y &#60;i&#62;",
  );
});

for (const address of [
  "javascript:alert(1)",
  "http://github.com/a/b",
  "https://github.com.example.com/a",
  "https://example.com/github.com",
  "https://me:pass@github.com/a",
  "https://github.com:8443/a",
  "//github.com/a",
  "",
  null,
]) {
  test(`${JSON.stringify(address)} is not a link`, () => {
    assert.equal(safeLink(address), null);
    assert.equal(flat(link(address, "Ver")), "Ver");
  });
}

test("a link opens in another tab and says nothing of this one", () => {
  const text = flat(link("https://claude.ai/code/session_01", "Ver"));
  assert.match(text, /href="https:\/\/claude\.ai\/code\/session_01"/u);
  assert.match(text, /target="_blank" rel="noopener noreferrer"/u);
});

test("HTML in a title or a summary is text, in a ticket, the list and the sheet", () => {
  const evil = { title: ATTACK, summary: ATTACK, doneWhen: ATTACK };
  const view = viewOf(boardOf([topic("list", "free", evil)]));
  isText(column(view, "next"));
  isText(flat(renderList(view)));
  isText(topicSheet(view, null));
});

test("HTML in the name and the texts of a group is text", () => {
  const patch = (data) => ({
    ...data,
    groups: data.groups.map((group) => ({
      ...group,
      title: ATTACK,
      goal: ATTACK,
      guidelines: { ...group.guidelines, prioritize: ATTACK },
    })),
  });
  const view = viewOf(boardOf([topic("list")], { patch }));
  isText(flat(renderGroups(view)));
  isText(flat(renderPlans(view)));
});

test("HTML in a decision, a problem, a failure and a file is text", () => {
  const evil = decision({
    title: ATTACK,
    text: ATTACK,
    risk: ATTACK,
    source: ATTACK,
    decidedBy: ATTACK,
    discarded: ATTACK,
  });
  const board = boardOf([ready()]);
  const view = viewOf(
    {
      ...board,
      problems: [{ repo: "acme/widgets", unread: true, text: ATTACK }],
    },
    { failures: new Map([[KEY, ATTACK]]) },
  );
  const value = { source: "branch", decisions: [evil] };
  isText(topicSheet(view, { state: "ready", value }));
  isText(topicSheet(view, { state: "failed", text: ATTACK }));
  isText(flat(renderNotices(view)));
  isText(column(view, "yours"));
  const closings = {
    keys: [KEY],
    titles: new Map([[KEY, ATTACK]]),
    previews: new Map([
      [KEY, { state: "ready", value: { ignored: [ATTACK], more: 0 } }],
    ]),
    results: null,
  };
  isText(flat(renderSheet({ kind: "close", closings }, view)));
});

test("HTML in what is half done is text", () => {
  const patch = (data) => ({
    ...data,
    concessions: [
      {
        slug: "x",
        title: ATTACK,
        topic: "list",
        issue: 7,
        pr: 8,
        status: "open",
        today: ATTACK,
        complete: ATTACK,
        meanwhile: ATTACK,
        revisit: { kind: "signal", text: ATTACK, reason: ATTACK },
        due: true,
        repo: "acme/widgets",
      },
    ],
    pendingStubs: [{ path: ATTACK, consumer: "list", provider: "list" }],
  });
  const view = viewOf(boardOf([topic("list")], { patch }));
  isText(flat(renderHalves(view)));
  isText(flat(renderSheet({ kind: "half", key: "acme/widgets:x" }, view)));
});

test("nothing is written with a style or an inline script", () => {
  const view = viewOf(boardOf([ready(), topic("cart")]));
  const all = [
    renderTop(view),
    renderGroups(view),
    renderPlans(view),
    renderList(view),
    renderNav(view, "yours"),
    renderSheet({ kind: "settings", slots: 3 }, view),
  ]
    .map(flat)
    .join("");
  assert.doesNotMatch(
    all + column(view, "yours") + column(view, "next"),
    /\sstyle=|\son[a-z]+=|<script/u,
  );
});

test("each empty section says so", () => {
  const view = viewOf(boardOf([topic("list", "blocked")]));
  assert.match(column(view, "yours"), /Empieza un tema nuevo/u);
  assert.match(column(view, "working"), /No hay temas en curso\./u);
  assert.match(column(view, "next"), /No hay temas libres/u);
  assert.match(flat(renderTop(view)), /Nada te espera/u);
  assert.match(
    flat(renderList({ ...view, filter: "free" })),
    /Aquí no hay temas\./u,
  );
});

test("without groups there is nothing to choose, and without topics it says what to do", () => {
  const patch = (data) => ({ ...data, groups: [] });
  const view = viewOf(boardOf([], { patch }));
  assert.equal(flat(renderGroups(view)), "");
  assert.match(flat(renderList(view)), /Todavía no hay temas/u);
  assert.match(column(view, "yours"), /Todavía no hay temas/u);
  const problems = [{ repo: "acme/widgets", unread: true, text: "No." }];
  const unread = viewOf({ ...view.board, problems });
  assert.match(column(unread, "yours"), /Cuando se pueda leer este repo/u);
});

test("a free topic starts, and with every slot taken it cannot", () => {
  const board = boardOf([topic("list")]);
  const free = column(viewOf(board), "next");
  assert.match(free, /data-do="start"[^>]*>Empezar</u);
  assert.doesNotMatch(free, /aria-disabled/u);
  assert.doesNotMatch(free, /Solo crear issue/u);

  const full = column(
    viewOf({ ...board, slots: { used: 10, total: 10 } }),
    "next",
  );
  assert.match(full, /aria-disabled="true"[^>]*>Cupo completo</u);
});

test("only the topic being started is waiting", () => {
  const view = viewOf(boardOf([topic("list"), topic("cart")]), {
    busy: new Map([[KEY, "start"]]),
  });
  const [first, second] = renderColumn(view, "next");
  assert.match(flat(first.content), /aria-disabled="true"[^>]*>Empezando…</u);
  assert.match(flat(second.content), />Empezar</u);
  assert.doesNotMatch(flat(second.content), /aria-disabled/u);
});

test("an alive session is answered in Claude, or in the terminal without a link", () => {
  const board = boardOf([ready()]);
  const url = "https://claude.ai/code/session_01";
  const linked = card(board, { session: { url, waiting: false } });
  assert.match(
    column(viewOf(linked), "yours"),
    /<a [^>]*href="https:\/\/claude\.ai\/code\/session_01"[^>]*>Responder<\/a>/u,
  );

  const local = card(board, { session: { url: null, waiting: false } });
  const text = column(viewOf(local), "yours");
  assert.match(text, /Está en la terminal de tu Mac/u);
  assert.doesNotMatch(text, /Responder|Seguir con Claude/u);

  const ended = column(viewOf(board), "yours");
  assert.match(ended, /data-do="resume"[^>]*>Seguir con Claude</u);
  assert.doesNotMatch(ended, /Responder/u);
});

test("each reason to be in «Te toca» is told apart", () => {
  const board = boardOf([ready()]);
  for (const [reason, said] of [
    ["ready", /Listo para tu OK, hace 2 h/u],
    ["blocked", /Se detuvo y te necesita/u],
    ["session-waiting", /La sesión te espera/u],
    ["to-close", /Merge hecho hace 2 h, falta cerrar/u],
    [null, /Este lo haces tú/u],
  ]) {
    assert.match(column(viewOf(card(board, { reason })), "yours"), said);
  }
});

test("without connection every button that asks the panel for something waits", () => {
  const board = boardOf([ready(), topic("cart")]);
  const view = viewOf(card(board, { reason: "to-close" }), { offline: true });
  assert.match(column(view, "yours"), /aria-disabled="true"[^>]*>Cerrar tema/u);
  assert.match(column(view, "next"), /aria-disabled="true"[^>]*>Empezar</u);
  assert.match(
    flat(renderSheet({ kind: "settings", slots: 3 }, view)),
    /data-on="cmux"[^>]*aria-disabled="true"/u,
  );
});

test("more waiting than working is told before starting another, without blocking", () => {
  const board = boardOf([ready(), topic("cart")]);
  assert.equal(board.moreWaitingThanWorking, true);
  const text = column(viewOf(board), "next");
  assert.match(text, /Hay más temas esperando tu OK/u);
  assert.match(text, /data-do="start"[^>]*>Empezar</u);
});

test("a repo that could not be read is told, with the time of what is shown", () => {
  const board = boardOf([topic("list")]);
  const view = viewOf({
    ...board,
    repos: [{ ...board.repos[0], stale: true }],
    problems: [
      { repo: "acme/widgets", unread: true, text: "Revisa la conexión." },
      { repo: "acme/widgets", unread: false, text: "Un aviso." },
    ],
  });
  const text = flat(renderNotices(view));
  assert.match(text, /Revisa la conexión\. Se muestra lo de las \d/u);
  assert.doesNotMatch(text, /Un aviso/u);
});

test("the decisions with risk go first", () => {
  const view = viewOf(boardOf([ready()]));
  const value = {
    source: "branch",
    decisions: [decision(), decision({ title: "Otra", risk: "Se pierde." })],
  };
  const text = topicSheet(view, { state: "ready", value });
  assert.ok(text.indexOf("Otra") < text.indexOf("Una"));
  assert.match(text, /Decisión de riesgo/u);
  assert.match(
    topicSheet(view, { state: "loading" }),
    /Leyendo las decisiones/u,
  );
  assert.match(
    topicSheet(view, { state: "ready", value: { ...value, decisions: [] } }),
    /No hay decisiones anotadas/u,
  );
});

test("the sheet of a topic links its issue and PR and says what it waits for", () => {
  const board = boardOf([
    topic("list", "in-progress", {
      prs: [pr()],
      waitingFor: ["cart"],
      unblocks: ["cart"],
    }),
    topic("cart", "blocked", { waitingFor: ["list"] }),
  ]);
  const text = topicSheet(viewOf(board), null);
  assert.match(text, /href="https:\/\/github\.com\/acme\/widgets\/pull\/8"/u);
  assert.match(text, /href="https:\/\/github\.com\/acme\/widgets\/issues\/7"/u);
  assert.match(text, /Espera a<\/dt>.*Tema cart/su);
  assert.match(text, /Destraba<\/dt>.*Tema cart/su);
});

test("a topic that left the board says so in its sheet", () => {
  const view = viewOf(boardOf([]));
  assert.match(topicSheet(view, null), /Este tema ya no está en el panel/u);
});

const closeSheet = (view, more = {}) =>
  flat(
    renderSheet(
      {
        kind: "close",
        closings: {
          keys: [KEY],
          titles: new Map([[KEY, "La lista"]]),
          previews: new Map(
            (more.keys ?? [KEY]).map((key) => [
              key,
              { state: "ready", value: { ignored: [], more: 0 } },
            ]),
          ),
          results: null,
          ...more,
        },
      },
      view,
    ),
  );

const toClose = (...ids) => {
  const board = boardOf(ids.map((id) => topic(id, "in-progress")));
  return {
    ...board,
    cards: board.cards.map((one) => ({
      ...one,
      section: "yours",
      reason: "to-close",
    })),
  };
};

test("closing says which files go, when it cannot know, and waits until it knows", () => {
  const view = viewOf(toClose("list"));
  const ask = (preview) =>
    closeSheet(view, { previews: new Map([[KEY, preview]]) });

  const known = ask({ state: "ready", value: { ignored: [".env"], more: 3 } });
  assert.match(known, /<code>\.env<\/code>/u);
  assert.match(known, /y 3 más/u);
  assert.match(known, />Sí, cerrar</u);
  assert.doesNotMatch(known, /aria-disabled/u);
  assert.match(
    ask({ state: "loading" }),
    /aria-disabled="true"[^>]*>Sí, cerrar</u,
  );
  const failed = ask({ state: "failed", text: "Git no contestó." });
  assert.match(failed, /No se puede saber qué archivos.*Git no contestó\./su);
  assert.doesNotMatch(failed, /No se encontraron archivos/u);
});

test("a topic that can no longer be closed says so, and alone it closes nothing", () => {
  const gone = closeSheet(viewOf(boardOf([])));
  assert.match(gone, /Este tema ya no está en el panel/u);
  assert.match(gone, /aria-disabled="true"[^>]*>Sí, cerrar</u);

  const other = closeSheet(viewOf(boardOf([ready()])));
  assert.match(other, /Este tema ya no está por cerrar/u);
  assert.match(other, /aria-disabled="true"[^>]*>Sí, cerrar</u);

  const keys = [KEY, "acme/widgets:cart", "acme/widgets:pay"];
  const all = closeSheet(viewOf(toClose("list", "cart", "pay")), { keys });
  assert.match(all, />Sí, cerrar los 3</u);
  const some = closeSheet(viewOf(toClose("cart", "pay")), { keys });
  assert.match(some, /Este tema ya no está en el panel/u);
  assert.match(some, />Sí, cerrar los 2</u);
  assert.doesNotMatch(some, /aria-disabled/u);
});

test("how each closing went is told apart, also when it is not known", () => {
  for (const [result, said] of [
    [{ state: "closed", text: "" }, /Cerrado/u],
    [
      { state: "kept", text: "Tiene cambios." },
      /No se cerró.*Tiene cambios\./su,
    ],
    [{ state: "unknown" }, /No se sabe si se cerró/u],
    [{ state: "open" }, /Sigue abierto/u],
    [{ state: "skipped" }, /No se intentó/u],
  ]) {
    const text = closeSheet(viewOf(toClose("list")), {
      results: new Map([[KEY, result]]),
    });
    assert.match(text, said);
    assert.match(text, />Listo</u);
  }
});

test("a topic with an issue that nobody works on says it and can be started", () => {
  const view = viewOf(boardOf([topic("list", "with-issue")]));
  const text = column(view, "next");
  assert.match(text, /Tiene issue y nadie lo está trabajando/u);
  assert.match(text, /Issue #7/u);
  assert.match(text, /data-do="start"[^>]*>Empezar</u);
  assert.match(flat(renderList(view)), /Issue #7.*Libre/su);
});

test("each button of a topic is described by its title, whose heading holds its button", () => {
  const view = viewOf(boardOf([topic("list")]));
  const text = column(view, "next");
  const [, id] = /<h3 id="([^"\s]+)"><button [^>]*data-do="see"/u.exec(text);
  assert.match(
    text,
    new RegExp(`data-do="start"[^>]*aria-describedby="${id}"`, "u"),
  );
  assert.match(
    topicSheet(view, null),
    /data-do="start"[^>]*aria-describedby="sheet-title"/u,
  );
});

test("closing several leaves the result of each one", () => {
  const view = viewOf(boardOf([ready()]));
  const text = flat(
    renderSheet(
      {
        kind: "close",
        closings: {
          keys: ["a/b:x", "a/b:y", "a/b:z"],
          titles: new Map([
            ["a/b:x", "Uno"],
            ["a/b:y", "Dos"],
            ["a/b:z", "Tres"],
          ]),
          previews: new Map(),
          results: new Map([
            ["a/b:x", { state: "closed", text: "Cerrado. Se borró." }],
            ["a/b:y", { state: "kept", text: "Tiene cambios." }],
            ["a/b:z", { state: "closing" }],
          ]),
        },
      },
      view,
    ),
  );
  assert.match(
    text,
    /Uno.*Cerrado.*Dos.*No se cerró.*Tiene cambios\..*Tres.*Cerrando…/su,
  );
});

test("the settings show the link only if there is one", () => {
  const board = boardOf([]);
  const sheet = (more) =>
    renderSheet({ kind: "settings", slots: 1 }, viewOf({ ...board, ...more }))
      .text;
  assert.match(sheet({}), /topics-board link/u);
  assert.doesNotMatch(sheet({}), /Copiar enlace/u);
  const link = "http://mac.example.ts.net:4790";
  assert.match(
    sheet({ link }),
    /http:\/\/mac\.example\.ts\.net:4790.*Copiar enlace/su,
  );
  assert.match(sheet({}), /aria-label="Uno menos"\s+aria-disabled="true"/u);
  assert.match(sheet({}), /acme\/widgets.*Automático/su);
});

test("the groups are always in a list: the finished ones apart, and the chosen one marked", () => {
  const board = boardOf([topic("list")]);
  const [group] = board.groups;
  const old = { ...group, key: "a/b:old", title: "Viejo", finished: true };
  const view = viewOf({ ...board, groups: [group, old] });
  const all = flat(renderGroups(view));
  assert.match(all, /<select id="group"/u);
  assert.match(all, /<option value="" selected>Todos los grupos</u);
  assert.match(all, /<optgroup label="Terminados"><option value="a\/b:old">/u);
  assert.match(all, /0 de 1 hecho, 0 en curso/u);

  const one = flat(renderGroups({ ...view, group: "a/b:old" }));
  assert.match(one, /<option value="a\/b:old" selected>Viejo</u);
  assert.equal(one.match(/ selected/gu).length, 1);
});

test("a topic with an open PR and no session is paused, not being worked on", () => {
  const board = boardOf([
    topic("list", "with-issue", { prs: [pr({ draft: true })] }),
  ]);
  const text = column(viewOf(board), "working");
  assert.match(text, /En pausa/u);
  assert.match(text, /Seguir con Claude/u);
});

test("each column says what it has, and the free slots", () => {
  const view = viewOf(boardOf([topic("list")]));
  assert.match(flat(renderWhy(view, "yours")), /Necesitan algo de ti/u);
  assert.match(flat(renderWhy(view, "next")), /Puedes empezar 10 más/u);
  const board = { ...view.board, slots: { used: 12, total: 10 } };
  assert.match(flat(renderWhy({ ...view, board }, "next")), /máximo/u);
});

test("without connection it says from when is what is shown", () => {
  const text = flat(renderOffline({ reason: null }, NOW));
  assert.match(text, /Sin conexión con el panel/u);
  assert.match(text, /lo último que se leyó, a las \d\d:\d\d/u);
  assert.match(text, /data-do="retry"/u);
  assert.doesNotMatch(flat(renderOffline({ reason: null }, null)), /último/u);
  isText(flat(renderOffline({ reason: ATTACK }, null)));
  assert.equal(flat(renderOffline(null, NOW)), "");
});

test("the page has the name of its repo and nothing of the others", () => {
  const board = boardOf([ready()]);
  const other = { ...board.repos[0], repo: "acme/shop" };
  const view = viewOf({
    ...board,
    repos: [...board.repos, other],
    names: ["acme/widgets", "acme/shop"],
  });
  const text = flat(renderTop(view));
  assert.match(text, /<h1>widgets<\/h1>/u);
  assert.doesNotMatch(text, /shop/u);
  assert.match(flat(renderMissing()), /npx agent-kitchen apply/u);
});

test("a repo whose first read goes on is not said to be empty", () => {
  const board = boardOf([]);
  const view = viewOf({
    ...board,
    repos: [{ ...board.repos[0], readAt: null }],
  });
  assert.doesNotMatch(flat(renderTop(view)), /Nada te espera/u);
  assert.doesNotMatch(column(view, "yours"), /Todavía no hay temas/u);
});
