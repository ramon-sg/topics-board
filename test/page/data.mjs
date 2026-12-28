/** @file Invented data for the page: a bakery that does not exist. Nothing here is real. */

const SHOP = "acme/tienda";
const KITCHEN = "acme/cocina";
const DELIVERY = "acme/reparto";
const MINUTE = 60_000;
const FIRST_ISSUE = 40;

/** How many things the scene with a lot of everything has. */
const MANY_TOPICS = 60;
const MANY_GROUPS = 12;

const LONG =
  "Que la persona que atiende el mostrador pueda cambiar un pedido ya pagado sin volver a cobrar ni perder el descuento de cliente frecuente";

const NO_LINES = {
  prioritize: "",
  sources: "",
  neverConcede: "",
  stopAndAsk: "",
};

/**
 * A group.
 * @param id - Its id.
 * @param title - Its name.
 * @param more - What else it says.
 * @returns It.
 */
const group = (id, title, more = {}) => ({
  id,
  title,
  goal: "",
  outOfScope: "",
  order: "",
  guidelines: NO_LINES,
  ...more,
});

/** The branch of a topic. */
const branchOf = (id) => `feat/${id}`;

/**
 * Makes topics with numbers for their issues and PRs.
 * @param now - The time.
 * @returns What makes each one.
 */
function maker(now) {
  let number = FIRST_ISSUE;

  return (id, title, state, more = {}) => {
    const { pr, ago = 0, labels = [], repo = SHOP, ...rest } = more;
    number += 2;
    const hasIssue = !["free", "blocked", "unread"].includes(state);
    const at = new Date(now - ago * MINUTE).toISOString();
    const url = `https://github.com/${repo}`;

    return {
      id,
      group: "vender",
      title,
      summary: "",
      repo,
      doneWhen: "",
      state,
      issue: hasIssue
        ? { number, url: `${url}/issues/${number}`, labels }
        : null,
      prs:
        pr === undefined
          ? []
          : [
              {
                number: number + 1,
                url: `${url}/pull/${number + 1}`,
                state: "OPEN",
                draft: false,
                attention: null,
                branch: branchOf(id),
                updatedAt: at,
                mergedAt: pr.state === "MERGED" ? at : null,
                ...pr,
              },
            ],
      waitingFor: [],
      unblocks: [],
      ...rest,
    };
  };
}

/**
 * What a repo gives.
 * @param repo - Its name.
 * @param groups - Its groups.
 * @param topics - Its topics.
 * @param more - What else.
 * @returns It.
 */
const repoData = (repo, groups, topics, more = {}) => ({
  repo,
  dataVersion: 3,
  groups,
  topics,
  concessions: [],
  pendingStubs: [],
  problems: 0,
  rejected: [],
  warnings: 0,
  ...more,
});

/**
 * A session of a topic, alive in its worktree.
 * @param id - The topic.
 * @param more - What is different of it.
 * @returns It.
 */
export const session = (id, more = {}) => ({
  pid: 1,
  cwd: `/demo/${id}`,
  status: "busy",
  name: id,
  remoteId: `session_${id}`,
  waiting: false,
  startedAt: 1,
  ...more,
});

/**
 * A usual day: some of everything.
 * @param now - The time.
 * @returns The repos and the sessions.
 */
function usual(now) {
  const topic = maker(now);
  const merged = { state: "MERGED" };
  const shop = [
    topic("pagar-al-retirar", "Pagar al retirar el pedido", "in-progress", {
      pr: { attention: "ready" },
      ago: 6,
      summary: "eliges pagar en el local y el pedido queda reservado igual.",
      doneWhen:
        "un pedido sin pago aparece como «por cobrar» y, al cobrarlo, sale el recibo.",
      unblocks: ["recibo-por-correo"],
    }),
    topic("horario-feriados", "Horario de los feriados", "in-progress", {
      pr: { attention: "blocked", draft: true },
      ago: 38,
      summary: "la tienda dice sola cuándo no se atiende.",
      doneWhen: "un feriado cierra las reservas de ese día.",
    }),
    topic("buscar-panes", "Buscar un pan por su nombre", "in-progress", {
      pr: { draft: true },
      ago: 12,
      summary: "escribes `integral` y ves solo esos panes.",
      doneWhen: "la búsqueda encuentra aunque falte un acento.",
      unblocks: ["panes-parecidos"],
    }),
    topic("catalogo", "El catálogo de panes", "done", {
      pr: merged,
      ago: 11,
      summary: "se ven los panes de hoy, con su precio y si quedan.",
      doneWhen: "un pan agotado no se puede pedir.",
    }),
    topic("carrito", "Guardar el pedido a medias", "done", {
      pr: merged,
      ago: 51,
      summary: "cierras la página y al volver tu pedido sigue ahí.",
    }),
    topic("fotos", "Fotos de cada pan", "in-progress", {
      pr: {},
      ago: 200,
      summary: "cada pan se ve en grande antes de pedirlo.",
    }),
    topic("aviso-listo", "Avisar que el pedido está listo", "free", {
      summary: "llega un mensaje cuando puedes pasar a buscarlo.",
      doneWhen: "el aviso llega una sola vez, también si se cambia el pedido.",
      unblocks: ["elegir-hora"],
    }),
    topic("cambiar-pedido", LONG, "free", {
      summary: "el pedido se corrige en el momento, delante del cliente.",
    }),
    topic("recibo-por-correo", "Mandar el recibo por correo", "blocked", {
      waitingFor: ["pagar-al-retirar"],
    }),
    topic("panes-parecidos", "Sugerir panes parecidos", "blocked", {
      waitingFor: ["buscar-panes"],
    }),
    topic("elegir-hora", "Elegir la hora de retiro", "blocked", {
      waitingFor: ["aviso-listo"],
    }),
    topic("cuenta", "Entrar con tu correo", "done", { ago: 5000, pr: merged }),
    topic("cupones", "Cupones de papel", "discarded"),
  ];

  const kitchen = [
    topic("lista-del-dia", "La lista de lo que hay que hornear", "with-issue", {
      group: "cocina",
      repo: KITCHEN,
      summary: "la cocina ve cuánto falta de cada pan.",
    }),
    topic("pedir-harina", "Avisar cuando queda poca harina", "with-issue", {
      group: "cocina",
      repo: KITCHEN,
      summary: "antes de quedarse sin harina, la cocina recibe un aviso.",
    }),
    topic("comprar-horno", "Elegir el horno nuevo", "with-issue", {
      group: "cocina",
      repo: KITCHEN,
      labels: ["needs-human"],
      summary: "hay que decidir entre los dos modelos que caben.",
    }),
    topic("merma", "Anotar lo que sobra", "free", {
      group: "cocina",
      repo: KITCHEN,
      summary: "al cerrar se anota lo que quedó, para hornear menos mañana.",
    }),
    topic("primer-local", "Abrir el primer local", "done", {
      group: "local",
      repo: KITCHEN,
      ago: 90_000,
      pr: merged,
    }),
  ];

  return {
    repos: [
      repoData(
        SHOP,
        [
          group("vender", "Vender pan en línea", {
            goal: "Que cualquiera pida su pan desde el teléfono y lo retire sin hacer fila.",
            outOfScope: "El reparto a domicilio.",
            guidelines: {
              prioritize: "Lo que se nota en el mostrador.",
              sources: "La guía de la tienda y después el código.",
              neverConcede: "Los cobros y los datos de las personas.",
              stopAndAsk: "Si cambia un precio.",
            },
          }),
        ],
        shop,
        {
          concessions: [
            {
              slug: "precio-fijo",
              title: "El precio no cambia por cantidad",
              topic: "catalogo",
              issue: 44,
              pr: 45,
              status: "open",
              today: "Una docena cuesta lo mismo que doce panes sueltos.",
              complete: "Descuento por docena, elegido por la tienda.",
              meanwhile: "Se cobra de a uno; nadie paga de más.",
              revisit: {
                kind: "date",
                date: "2027-01-05",
                reason: "Ese día cambia la lista de precios.",
              },
              due: true,
              repo: SHOP,
            },
            {
              slug: "sin-tildes",
              title: "La búsqueda no corrige errores al escribir",
              topic: "buscar-panes",
              issue: 0,
              pr: 0,
              status: "open",
              today: "«intgral» no encuentra nada.",
              complete: "Encuentra también con una letra cambiada.",
              meanwhile: "Se ven los panes más pedidos.",
              revisit: { kind: "topic", id: "panes-parecidos", reason: null },
              due: false,
              repo: SHOP,
            },
            {
              slug: "una-foto",
              title: "Una sola foto por pan",
              topic: "fotos",
              issue: 0,
              pr: 0,
              status: "open",
              today: "Cada pan tiene una foto.",
              complete: "Varias, con el corte.",
              meanwhile: "La foto muestra el pan entero.",
              revisit: {
                kind: "signal",
                text: "alguien pregunta cómo es por dentro",
                reason: null,
              },
              due: false,
              repo: SHOP,
            },
          ],
          pendingStubs: [
            {
              path: "src/pagos/caja.stub.ts",
              consumer: "carrito",
              provider: "catalogo",
            },
          ],
          warnings: 2,
        },
      ),
      repoData(
        KITCHEN,
        [
          group("cocina", "La cocina al día", {
            goal: "Hornear lo justo cada mañana.",
          }),
          group("local", "Primer local"),
        ],
        kitchen,
      ),
      {
        repo: DELIVERY,
        problem: `Leer ${DELIVERY} tardó demasiado. Revisa la conexión y vuelve a intentar.`,
      },
    ],
    sessions: [
      session("pagar-al-retirar"),
      session("horario-feriados"),
      session("buscar-panes", { remoteId: null }),
      session("lista-del-dia", { cwd: `/demo/${KITCHEN}` }),
    ],
  };
}

/**
 * A lot of everything, with long titles.
 * @param now - The time.
 * @returns The repos and the sessions.
 */
function many(now) {
  const topic = maker(now);
  const groups = Array.from({ length: MANY_GROUPS }, (_none, index) =>
    group(
      `grupo-${index}`,
      index % 3 === 0 ? LONG : `Grupo de prueba ${index + 1}`,
    ),
  );

  const kinds = [
    ["in-progress", { pr: { attention: "ready" }, ago: 90 }],
    ["done", { pr: { state: "MERGED" }, ago: 3000 }],
    ["free", { unblocks: ["tema-3"] }],
    ["blocked", { waitingFor: ["tema-2", "tema-0", "tema-5"] }],
    ["in-progress", { pr: {}, ago: 5 }],
  ];

  const topics = Array.from({ length: MANY_TOPICS }, (_none, index) => {
    // NOTE: more wait than work, so the page has to say it.
    const [state, more] = kinds[index > 40 && index % 5 === 4 ? 0 : index % 5];

    return topic(
      `tema-${index}`,
      index % 4 === 0
        ? LONG
        : `Tema ${index} con-una-palabra-larguísima_que_no_se_puede_cortar_en_ningún_lado`,
      state,
      {
        ...more,
        group: `grupo-${index % MANY_GROUPS}`,
        summary: LONG,
        doneWhen: LONG,
      },
    );
  });

  return { repos: [repoData(SHOP, groups, topics)], sessions: [] };
}

/** What each scene has. */
export const scenes = {
  usual,
  many,
  /** Groups and topics, and nothing to do. */
  quiet: () => ({
    repos: [
      repoData(
        SHOP,
        [group("vender", "Vender pan en línea")],
        [maker(0)("elegir-hora", "Elegir la hora de retiro", "blocked")],
      ),
    ],
    sessions: [],
  }),
  /** A repo without topics yet. */
  empty: () => ({ repos: [repoData(SHOP, [], [])], sessions: [] }),
};

/**
 * What was decided in any topic.
 * @param id - The topic: one has none and one cannot be read.
 * @returns It, as the panel answers it.
 */
export function decisionsOf(id) {
  if (id === "fotos") {
    return {
      error: "Leer las decisiones tardó demasiado. Vuelve a intentar.",
    };
  }

  if (id === "carrito") return { source: "base", decisions: [] };

  return {
    source: "branch",
    decisions: [
      {
        title: "El número del pedido es de tres cifras",
        risk: null,
        decidedBy: "el agente",
        source: "`docs/mostrador.md`",
        discarded: "Letras: por teléfono se confunden.",
        text: "Se dice fácil en voz alta y alcanza para un día.",
      },
      {
        title: "La reserva sin pago vence a las dos horas",
        risk: "Alguien que llega tarde pierde su pan.",
        decidedBy: "el agente",
        source: "La directriz del grupo",
        discarded: "Guardarla todo el día: el pan sobra.",
        text: "Pasado ese tiempo el pan vuelve a la venta y se avisa.",
      },
      {
        title: "El recibo sale también en papel",
        risk: null,
        decidedBy: "Ana",
        source: "Conversación en la issue",
        discarded: null,
        text: "La impresora ya está en el mostrador.",
      },
    ],
  };
}
