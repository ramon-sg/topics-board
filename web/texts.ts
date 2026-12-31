/** @file Every text of the page, in Spanish. */

/**
 * A count with its noun.
 * @param count - How many.
 * @param one - The noun for one.
 * @param many - The noun for the rest.
 * @returns Both.
 * @example plural(2, "tema", "temas") // "2 temas"
 */
export function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

const TOPIC = "tema";
const TOPICS = "temas";
const CLOSE_TOPIC = "Cerrar tema";
const RETRY = "Volver a intentar";

/** What the page says, by where it says it. */
export const texts = {
  title: "Temas",
  top: {
    waiting: (count: number): string =>
      plural(count, "tema te espera", "temas te esperan"),
    nothing: "Nada te espera",
    loading: "Leyendo los temas",
    noBoard: "No se pudo leer el panel",
    firstRead: "La primera vez puede tardar un minuto.",
  },
  refresh: {
    label: "Actualizar",
    going: "Actualizando",
    done: "Al día con GitHub",
    later: "Sigue leyendo. Lo nuevo aparece solo.",
  },
  offline: {
    title: "Sin conexión con el panel",
    since: (time: string): string =>
      `Esto es lo último que se leyó, a las ${time}.`,
    help: "Revisa que el Mac esté encendido y que el panel esté abierto.",
    retry: RETRY,
    failed: "El panel tuvo un problema",
    back: "Volvió la conexión con el panel",
  },
  sections: {
    yours: {
      title: "Te toca",
      why: "Necesitan algo de ti para avanzar.",
      empty: "Nada te espera. Empieza un tema nuevo en «Por empezar».",
    },
    working: {
      title: "En curso",
      why: "Claude los está haciendo, o quedaron en pausa.",
      empty: "No hay temas en curso.",
    },
    next: {
      title: "Por empezar",
      why: (free: number): string =>
        free > 0
          ? `No esperan a otro tema. Puedes empezar ${free} más.`
          : "Este Mac ya tiene el máximo de temas a la vez.",
      empty:
        "No hay temas libres. Se destraban al terminar lo que está en curso.",
    },
    topics: {
      title: "Todos los temas",
      nav: "Temas",
      empty: "Aquí no hay temas.",
    },
    label: "Secciones",
    idle: "No hay temas en curso ni por empezar.",
  },
  waitingFirst: {
    text: "Hay más temas esperando tu OK que trabajando. Conviene responder esos antes de empezar otro.",
    go: "Ver los que te esperan",
  },
  noTopics:
    "Todavía no hay temas. Escríbelos en un repo con la skill topics, o suma uno que ya los tenga con issue-flow topics register.",
  unreadTopics: "Cuando se pueda leer este repo, sus temas aparecen aquí.",
  repos: {
    missing: "Este repo no está en el panel",
    missingHelp: "Para sumarlo, corre `npx agent-kitchen apply` en ese repo.",
  },
  groups: {
    label: "Grupo",
    all: "Todos los grupos",
    active: "Con temas pendientes",
    finished: "Terminados",
    progress: (done: number, total: number): string =>
      `${done} de ${total} ${total === 1 ? "hecho" : "hechos"}`,
    going: (count: number): string => `${count} en curso`,
    waiting: (count: number): string =>
      count === 1 ? "1 te espera" : `${count} te esperan`,
    storedIn: "Los temas se guardan en",
    inDoubt: "Ante la duda",
    prioritize: "Primero",
    sources: "Fuentes",
    neverConcede: "Nunca a medias",
    stopAndAsk: "Parar y preguntar",
    outOfScope: "Fuera",
  },
  status: {
    ready: (ago: string): string => `Listo para tu OK${ago}`,
    stopped: (ago: string): string => `Se detuvo y te necesita${ago}`,
    sessionWaiting: "La sesión te espera",
    human: "Este lo haces tú",
    toClose: (ago: string): string => `Merge hecho${ago}, falta cerrar`,
    starting: "Empezando",
    working: (ago: string): string =>
      ago === "" ? "En desarrollo" : `En desarrollo, último cambio${ago}`,
    paused: (ago: string): string =>
      ago === ""
        ? "En pausa: no hay una sesión abierta en este Mac"
        : `En pausa, último cambio${ago}`,
    justStarted: "Recién empezado",
    untaken: "Tiene issue y nadie lo está trabajando",
    noSession: "Tiene issue, pero no hay una sesión abierta en este Mac",
    canStart: "Se puede empezar",
    hasSession: "Libre, pero ya tiene una sesión abierta",
    waits: (count: number): string => `Espera a ${count}`,
    blocked: "Bloqueado",
    unread: "No se pudo leer su estado",
    done: "Hecho",
    discarded: "Descartado",
  },
  short: {
    ready: "Tu OK",
    stopped: "Detenido",
    sessionWaiting: "Te espera",
    human: "Lo haces tú",
    toClose: "Por cerrar",
    starting: "Empezando",
    working: "Trabajando",
    paused: "En pausa",
    free: "Libre",
    blocked: "Bloqueado",
    unread: "Sin leer",
    done: "Hecho",
    discarded: "Descartado",
  },
  ago: {
    now: "hace un momento",
    minutes: (count: number): string => `hace ${count} min`,
    hours: (count: number): string => `hace ${count} h`,
    days: (count: number): string => `hace ${plural(count, "día", "días")}`,
  },
  steps: {
    issue: (number: number): string => `Issue #${number}`,
    pr: (number: number): string => `PR #${number}`,
    prs: (count: number): string => `${count} PR`,
    noPr: "PR",
    open: "Abierta",
    closed: "Cerrada",
    notOpened: "Sin abrir",
    draft: "Borrador",
    prOpen: "Abierto",
    waitsForYou: "Te espera",
    accepted: "Aceptado",
    merge: "Merge",
    done: "Hecho",
    pending: "Pendiente",
    close: "Cierre",
    yours: "Te toca",
    later: "Después",
    unknown: "No se sabe",
  },
  unblocks: (count: number): string =>
    `Destraba ${plural(count, TOPIC, TOPICS)}`,
  whenDone: "al terminar",
  inRepo: "En",
  actions: {
    answer: "Responder",
    openClaude: "Abrir en Claude",
    decisions: "Decisiones",
    resume: "Seguir con Claude",
    start: "Empezar",
    close: CLOSE_TOPIC,
    closeMany: (count: number): string => `Cerrar los ${count}`,
    full: "Cupo completo",
    starting: "Empezando…",
    resuming: "Abriendo…",
    closing: "Cerrando…",
    details: "Ver detalles",
    seeIssue: "Ver la issue",
    inTerminal: "Está en la terminal de tu Mac",
  },
  results: {
    lost: "Se cortó la conexión y no se sabe si alcanzó a hacerse. Míralo aquí antes de volver a intentar.",
    unknownClose:
      "No se sabe si se cerró: se cortó la conexión. Cuando vuelva, aquí se ve cómo quedó.",
    stillOpen: "Sigue abierto. Puedes volver a cerrarlo.",
    closedLater: (title: string): string => `Se cerró «${title}»`,
    odd: "El panel respondió algo que no se entiende. Actualiza la página.",
    summary: (closed: number, kept: number, unknown: number): string =>
      [
        plural(closed, "tema cerrado", "temas cerrados"),
        kept > 0 && `${kept} sin cerrar`,
        unknown > 0 && `${unknown} sin saber`,
      ]
        .filter(Boolean)
        .join(", "),
  },
  filters: {
    label: "Qué temas ver",
    all: "Todos",
    going: "En curso",
    free: "Libres",
    blocked: "Bloqueados",
    done: "Hechos",
  },
  list: {
    waitsFor: "Espera a: ",
    noIssue: "Sin issue",
  },
  halves: {
    title: "A medias",
    hint: "Lo que se entregó incompleto a propósito y lo que falta conectar.",
    due: "Vencida",
    open: "Pendiente",
    stub: "Por conectar",
    stubTitle: (consumer: string, provider: string): string =>
      `«${consumer}» con «${provider}»`,
    more: (count: number): string => `Ver los ${count}`,
    byTopic: (title: string): string => `Se retoma con «${title}»`,
    byDate: (date: string): string => `Se retoma el ${date}`,
    bySignal: (text: string): string => `Se retoma con esta señal: ${text}`,
    today: "Hoy",
    complete: "Completo sería",
    meanwhile: "Mientras tanto",
    revisit: "Cuándo se retoma",
    why: "Por qué",
    topic: "Tema",
    where: "Repo",
    gone: "Esto ya no está a medias.",
  },
  problems: {
    unread: "No se pudo leer este repo",
    stale: (time: string): string => `Se muestra lo de las ${time}.`,
    settings: "Los ajustes no se pudieron leer",
    warnings: "Avisos del repo",
  },
  sheet: {
    close: "Cerrar esta ficha",
    back: "Volver",
    done: "Listo",
    gone: "Este tema ya no está en el panel.",
    risk: "Decisión de riesgo",
    others: "Otras decisiones",
    decisions: "Decisiones",
    loading: "Leyendo las decisiones…",
    noDecisions: "No hay decisiones anotadas en este tema.",
    danger: "Riesgo",
    discarded: "Se descartó",
    decidedBy: "Decidió",
    source: "Fuente",
    retry: RETRY,
    doneWhen: "Hecho cuando",
    waitsFor: "Espera a",
    unblocks: "Destraba",
    others2: (count: number): string => `y ${count} más después`,
    github: "En GitHub",
    group: "Grupo",
    where: "Repo y tema",
  },
  close: {
    title: (count: number): string =>
      count === 1 ? "¿Cerrar este tema?" : `¿Cerrar ${count} temas?`,
    results: "Cierre de temas",
    explain:
      "Termina Claude, borra el worktree con sus archivos ignorados, como .env, y cierra la terminal. Si hay cambios sin subir, no se toca nada y se dice por qué.",
    looking: "Mirando qué archivos ignorados se borrarían…",
    files: "Se borran estos archivos ignorados por git:",
    more: (count: number): string => `y ${count} más`,
    noFiles: "No se encontraron archivos ignorados que borrar.",
    unknown: "No se puede saber qué archivos ignorados se borrarían.",
    waiting: "En espera",
    closing: "Cerrando…",
    closed: "Cerrado",
    kept: "No se cerró",
    lost: "No se sabe si se cerró",
    lostHelp: "Se cortó la conexión. Cuando vuelva, aquí se ve cómo quedó.",
    open: "Sigue abierto",
    skipped: "No se intentó",
    notNow: "Este tema ya no está por cerrar.",
    confirm: (count: number): string =>
      count > 1 ? `Sí, cerrar los ${count}` : "Sí, cerrar",
    keepGoing: "Puedes salir de aquí: sigue cerrando igual.",
  },
  settings: {
    title: "Ajustes",
    slots: "Temas a la vez",
    chosen: (count: number): string =>
      plural(count, "tema a la vez", "temas a la vez"),
    less: "Uno menos",
    more: "Uno más",
    slotsHelp:
      "Suma los de todos los repos de este Mac. Si bajas el número, lo que ya está en curso sigue.",
    phone: "Abrir desde el teléfono",
    copy: "Copiar enlace",
    copied: "Enlace copiado",
    selected: "El enlace quedó seleccionado. Cópialo desde ahí.",
    phoneHelp:
      "Siempre es el mismo, aunque cierres y abras el panel. Funciona solo en tu red de Tailscale, con el Mac encendido.",
    noLink:
      "Todavía no tiene enlace. Para activarlo, corre esto en una terminal de tu Mac:",
    linkCommand: "topics-board link",
    terminal: "Dónde se abren los temas",
    terminals: { auto: "Automático", cmux: "cmux", default: "Terminal" },
    terminalHelp:
      "Automático usa cmux si está abierto y, si no, la terminal por defecto del Mac.",
    permissions: "Permisos en este repo",
    modes: { auto: "Automático", free: "Libre" },
    permissionsHelp:
      "Automático deja trabajar a Claude con los límites del repo. Libre no pregunta nada ni tiene límites.",
    permissionsHow:
      'Por seguridad no se cambia desde aquí. En el archivo de ajustes, escribe `"permissions": "auto"` o `"free"` en ese repo.',
    noRepos: "No hay repos en los ajustes.",
    badRepo: "Lo que dicen los ajustes de este repo tiene un error.",
    stored:
      "Se guarda en este Mac, en `~/.config/agent-kitchen/board.json`. No va a ningún repo.",
  },
};
