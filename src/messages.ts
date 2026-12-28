/** @file Every text the user reads, in Spanish. */

/** The texts. */
export const messages = {
  help: `Uso: topics-board [opciones]

Panel local de los temas de issue-flow.

Opciones:
  -h, --help  Muestra esta ayuda.
  --version   Muestra la versión.`,
  unknown: (args: string): string =>
    `No entiendo «${args}».\nMira las opciones con topics-board --help.`,
  config: {
    unreadable: (file: string, reason: string): string =>
      `No se puede leer ${file}: ${reason}`,
    notJson: (file: string): string => `${file} no es un JSON válido.`,
    notObject: (file: string): string => `${file} no tiene un objeto JSON.`,
    invalid: (file: string, field: string, expected: string): string =>
      `En ${file}, «${field}» tiene que ser ${expected}.`,
    unwritable: (file: string, reason: string): string =>
      `No se puede escribir ${file}: ${reason}`,
    busy: (lock: string): string =>
      `Otro proceso está escribiendo la configuración. Prueba de nuevo; si no hay ninguno, borra la carpeta ${lock}.`,
  },
  repos: {
    noFolder: (repo: string): string =>
      `No existe la carpeta de ${repo}. Corrige su «path» en board.json.`,
    noRunner: (repo: string): string =>
      `${repo} no tiene .agents/runner.json. Créalo con agent-kitchen apply en ese repo.`,
    badRunner: (repo: string): string =>
      `El .agents/runner.json de ${repo} no fija una versión exacta de @ramon-sg/issue-flow. Arréglalo con agent-kitchen apply en ese repo.`,
    oldFlow: (repo: string, version: string, oldest: string): string =>
      `${repo} usa issue-flow ${version} y el panel necesita ${oldest} o posterior. Actualízalo con agent-kitchen apply en ese repo.`,
    noProgram: (repo: string, name: string): string =>
      `No se encuentra «${name}», que hace falta para leer ${repo}. Instálalo.`,
    timeout: (repo: string): string =>
      `Leer ${repo} tardó demasiado. Revisa la conexión y vuelve a intentar.`,
    tooMuch: (repo: string): string =>
      `issue-flow escribió demasiado al leer ${repo}. Prueba issue-flow topics list en ese repo.`,
    installFailed: (repo: string, version: string): string =>
      `No se pudo instalar issue-flow ${version}, que hace falta para leer ${repo}. Revisa la conexión y que npm funcione.`,
    failed: (repo: string, reason: string): string =>
      `No se pudo leer ${repo}${reason && `: ${reason}`}. Corre issue-flow topics list en ese repo para ver más.`,
    rejected: (count: number, first: string): string =>
      `Quedó fuera lo que tiene un nombre que no sirve o repetido: ${count}, desde «${first}». Míralo con issue-flow topics check en ese repo.`,
    notJson: (repo: string): string =>
      `issue-flow no devolvió un JSON válido al leer ${repo}. Prueba issue-flow topics list --json en ese repo.`,
    badShape: (repo: string, field: string): string =>
      `Los datos de ${repo} no tienen la forma esperada en «${field}». Actualiza topics-board y el issue-flow de ese repo.`,
    olderData: (repo: string): string =>
      `El issue-flow de ${repo} da datos de un formato anterior. Actualízalo con agent-kitchen apply en ese repo.`,
    newerData: (repo: string): string =>
      `El issue-flow de ${repo} da datos de un formato más nuevo que este panel. Actualiza topics-board.`,
    otherRepo: (repo: string, found: string): string =>
      `La carpeta de ${repo} es de ${found}. Corrige su «path» en board.json.`,
    noTopics: (repo: string): string =>
      `${repo} no tiene docs/topics. Créala con issue-flow topics setup en ese repo.`,
    noWorktrees: (repo: string): string =>
      `Git no pudo listar los worktrees de ${repo}, así que no se sabe si sus temas terminados siguen abiertos. Prueba git worktree list en ese repo.`,
    notInSettings: (repo: string): string =>
      `${repo} no está en board.json y hay temas que se trabajan ahí. Agrégalo con issue-flow topics setup en ese repo.`,
    unsafeCache: (repo: string): string =>
      `No se puede leer ${repo}: la carpeta de topics-board en la caché no es solo tuya, y otro podría cambiar lo que se corre. Bórrala y vuelve a intentar.`,
    somePath: "(ruta)",
    badTopics: (count: number): string =>
      `Problemas al leer sus temas: ${count}. Míralos con issue-flow topics check en ese repo.`,
    warnings: (count: number): string =>
      `Avisos de issue-flow: ${count}. Míralos con issue-flow topics list en ese repo.`,
  },
  expected: {
    integer: (min: number, max: number): string =>
      `un número entero de ${min} a ${max}`,
    oneOf: (values: readonly string[]): string =>
      `uno de estos: ${values.map((value) => `"${value}"`).join(", ")}`,
    boolean: "true o false",
    object: "un objeto",
    path: "una ruta absoluta o que empiece con ~/",
  },
};
