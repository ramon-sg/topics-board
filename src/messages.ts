/** @file Every text the user reads, in Spanish. */

/** The texts. */
export const messages = {
  help: `Uso: topics-board <comando> [opciones]

Panel local de los temas de issue-flow.

Comandos:
  serve [--port <n>]  Abre el panel en este equipo, en el puerto de board.json. Si hay
                      Tailscale, lo publica ahí y muestra el link y el QR para el teléfono.
  app install         Arma la app para Mac y la deja en ~/Applications.
  app remove          Borra la app y sus datos.
  on                  Lo deja en segundo plano, hasta que lo apagues o reinicies el Mac.
  off                 Apaga el que está en segundo plano.
  status              Dice cómo va el que está en segundo plano.
  link                Publica el panel en tu red de Tailscale y muestra la dirección y el QR
                      de este repo. Con --repo <dueño/nombre>, los de otro; fuera de un repo,
                      las direcciones de todos.
  link --off          Deja de publicarlo, también las próximas veces.

Opciones:
  --no-tailscale  Con serve u on: no lo publica en Tailscale esta vez.
  --no-app        Con serve: no abre la app para Mac esta vez.
  -h, --help  Muestra esta ayuda.
  --version   Muestra la versión.`,
  unknown: (args: string): string =>
    `No entiendo «${args}».\nMira las opciones con topics-board --help.`,
  system: {
    noPermission: "no hay permiso",
    noSpace: "no queda espacio en el disco",
    isFolder: "ahí hay una carpeta",
    notFolder: "algo de esa ruta no es una carpeta",
    loop: "los enlaces simbólicos llevan de uno a otro sin fin",
    noReason: "el sistema no lo permitió",
  },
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
      `${repo} no tiene .agents/runner.json en este Mac. Si ya está en GitHub, corre git pull en ese repo; si no, créalo con agent-kitchen apply.`,
    behind: (repo: string): string =>
      `Tu copia de ${repo} está atrasada. Corre git pull en ese repo.`,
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
      `${repo} no está en board.json y hay temas que se trabajan ahí. Agrégalo con issue-flow topics register en ese repo.`,
    unsafeCache: (repo: string): string =>
      `No se puede leer ${repo}: la carpeta de topics-board en la caché no es solo tuya, y otro podría cambiar lo que se corre. Bórrala y vuelve a intentar.`,
    somePath: "(ruta)",
    badTopics: (count: number): string =>
      `Problemas al leer sus temas: ${count}. Míralos con issue-flow topics check en ese repo.`,
    warnings: (count: number): string =>
      `Avisos de issue-flow: ${count}. Míralos con issue-flow topics list en ese repo.`,
  },
  terminal: {
    badName: (name: string): string => `«${name}» no es el id de un tema.`,
    control:
      "No se puede correr un comando con saltos de línea u otros controles.",
    noCmux: "No se encuentra cmux. Instálalo o elige otra terminal en Ajustes.",
    silent:
      "cmux no responde. Ábrelo y activa su modo de automatización, o elige otra terminal en Ajustes.",
    notOpened: "cmux no pudo abrir la terminal. Vuelve a intentar.",
    maybeOpened:
      "cmux no dijo si abrió la terminal. Míralo ahí antes de volver a intentar.",
    noOpen: "No se pudo abrir la terminal de este equipo.",
    unsafeFolder:
      "La carpeta de topics-board en la caché no es solo tuya, y otro podría cambiar lo que se corre. Bórrala y vuelve a intentar.",
  },
  start: {
    done: "Se abrió su terminal. La sesión aparece en unos segundos.",
    unknown:
      "No se sabe si se abrió la terminal. Míralo en cmux antes de volver a intentar.",
    full: "Cupo completo. Cierra un tema o sube el cupo en Ajustes.",
    starting: "Ya se está abriendo.",
    "no-guard":
      "Ese repo no tiene claude-repo-guard en este equipo, y Claude pediría permiso a cada paso. Instálalo con agent-kitchen apply.",
    "not-free": "Ese tema ya no se puede empezar. Actualiza el panel.",
    "not-open":
      "Ese tema ya tiene una sesión abierta o ya no tiene un PR abierto. Actualiza el panel.",
  },
  close: {
    done: "Cerrado. Se borró su worktree.",
    onlyTerminal:
      "Se cerró su terminal. No se borró ningún worktree: no se encontró el suyo, o su rama se usa para algo más.",
    dirty:
      "No se tocó su worktree: tiene cambios sin commitear, algo de git a medias, un submódulo u otro repo dentro, o no se pudo revisar entero.",
    nested: (path: string): string =>
      `No se tocó su worktree: dentro hay otro repo, en «${path}», y ahí puede haber trabajo que no está en otro lado. Sácalo o bórralo y vuelve a intentar.`,
    unpushed:
      "No se tocó su worktree: tiene commits que no están en GitHub, o no se pudo comprobar.",
    locked: "No se tocó nada: alguien bloqueó su worktree a mano.",
    started:
      "No se tocó nada: su worktree lo tiene una sesión que se abrió fuera del panel. Ciérrala en su terminal y vuelve a intentar.",
    own: "No se tocó nada: el panel corre dentro de su worktree.",
    working:
      "Ahí hay una sesión de Claude trabajando, o no se sabe si trabaja. Su worktree y su terminal siguen ahí.",
    kept: "Su worktree y su terminal siguen ahí. Míralo con issue-flow worktree prune.",
    busy: "Su worktree ya no está, pero la terminal sigue abierta: algo corre en ella o cmux no respondió.",
    noPreview:
      "No se pudo ver qué archivos ignorados por git se borrarían con su worktree.",
    noProcesses:
      "No se tocó nada: no se pudo ver qué procesos corren en su worktree.",
  },
  decisions: {
    old: (repo: string, version: string, oldest: string): string =>
      `Las decisiones de un tema necesitan issue-flow ${oldest} o posterior, y ${repo} usa ${version}. Actualízalo con agent-kitchen apply en ese repo.`,
    timeout: "Leer las decisiones tardó demasiado. Vuelve a intentar.",
    failed: (reason: string): string =>
      `No se pudieron leer las decisiones${reason && `: ${reason}`}. Vuelve a intentar.`,
    badShape:
      "Las decisiones no tienen la forma esperada. Actualiza topics-board y el issue-flow de ese repo.",
    noRepo: "No se encuentra el repo de ese tema en este equipo.",
  },
  server: {
    runtimeGone: (file: string): string =>
      `Ya no está ${file}, con lo que corre el panel; quizás lo quitó una actualización. El panel se cierra para abrirse con el nuevo. Si no vuelve solo, ábrelo otra vez.`,
    listening: (url: string): string =>
      `Panel en ${url}\nPara cerrarlo: Ctrl-C.`,
    alreadyOpen: (url: string): string =>
      `El panel ya está abierto: ${url}\nEs el mismo para todos tus repos. Si lo abriste en otra terminal, se cierra con ella.`,
    notAdded:
      "Este repo no está en el panel. Súmalo con npx agent-kitchen apply.",
    portBusy: (port: number): string =>
      `El puerto ${port} está ocupado por otro programa. Ciérralo o cambia «port» en board.json.`,
    noListen: (port: number, code: string): string =>
      `No se pudo abrir el panel en el puerto ${port} (${code}). Cambia «port» en board.json.`,
    incomplete: (file: string): string =>
      `El paquete de topics-board está incompleto: falta ${file} de la página. Instálalo de nuevo.`,
    badPort: "El puerto tiene que ser un número entero de 1024 a 65535.",
    forbidden:
      "Este panel solo responde a su dueño, desde este Mac o por Tailscale.",
    badRequest: "No se entiende ese pedido.",
    notFound: "Eso no existe en el panel.",
    notAllowed: "Eso no se puede pedir así.",
    unknownTopic: "Ese tema ya no está en el panel. Actualízalo.",
    tooLarge: "El pedido es demasiado grande.",
    slowBody: "El pedido tardó demasiado en llegar.",
    badJson: "El pedido no trae un JSON válido.",
    failed: "Algo falló en el panel. Vuelve a intentar.",
    stopping: "El panel se está cerrando.",
    tooManyClients:
      "Hay demasiadas ventanas mirando el panel. Cierra alguna y vuelve a intentar.",
    otherAction: "Ya se está haciendo otra cosa con ese tema. Espera un poco.",
    saved: "Guardado.",
    unknownSetting: (field: string): string =>
      `«${field}» no se puede cambiar desde el panel.`,
    badSetting: (field: string, expected: string): string =>
      `«${field}» tiene que ser ${expected}.`,
    noChange: "El pedido no trae nada que cambiar.",
  },
  app: {
    onlyMac:
      "La app es solo para Mac. En otro equipo, usa el panel en el navegador.",
    oldSystem: (oldest: number): string =>
      `La app necesita macOS ${oldest} o posterior.`,
    badArch: "No hay una app para el procesador de este equipo.",
    noSpace: (needed: number): string =>
      `Falta espacio en el disco: armar la app necesita ${needed} GB libres.`,
    otherDisk:
      "Tu carpeta ~/Applications está en otro disco que ~/.cache, y la app no se puede cambiar de una vez. Pon XDG_CACHE_HOME en ese disco y vuelve a intentar.",
    offline:
      "No hay conexión con registry.npmjs.org, que hace falta para armar la app. Revísala y vuelve a intentar.",
    noNode: (oldest: string): string =>
      `Armar la app necesita Node ${oldest} o posterior, con su npm. Instálalo y vuelve a intentar.`,
    incomplete:
      "El paquete de topics-board está incompleto: faltan los archivos de la app. Instálalo de nuevo.",
    foreign: (app: string): string =>
      `En ${app} hay otra app, que no es la de topics-board, y no se tocó. Muévela o cámbiale el nombre.`,
    open: "La app está abierta. Ciérrala con ⌘Q y vuelve a intentar.",
    noPrograms: "no se pudo ver si la app está abierta.",
    unsafeCache:
      "La carpeta de topics-board en la caché no es solo tuya, y otro podría cambiar lo que se instala. Bórrala y vuelve a intentar.",
    packages: "Bajando lo que hace falta para armar la app…",
    electron: "Bajando Electron (unos 120 MB) y armando la app…",
    packagesFailed: (reason: string): string =>
      `No se pudo bajar lo que hace falta${reason && `: ${reason}`}. Revisa la conexión y vuelve a intentar.`,
    buildFailed: (reason: string): string =>
      `No se pudo bajar Electron o armar la app${reason && `: ${reason}`}. Revisa la conexión y vuelve a intentar.`,
    slow: "tardó demasiado",
    cancelled: "Cancelado. No se instaló nada.",
    badResult:
      "La app no quedó bien armada y no se instaló. Vuelve a intentar.",
    failed: (reason: string): string => `No se instaló la app: ${reason}`,
    notRestored: (kept: string): string =>
      `Tampoco se pudo volver a poner la que había. Está en ${kept}`,
    installed: (app: string): string =>
      `Lista: ${app}. Ábrela desde Spotlight.`,
    removed: "Se borraron la app y sus datos. El panel sigue igual.",
    notRemoved: (reason: string): string => `No se pudo borrar: ${reason}`,
    notInstalled: "No está instalada.",
    howToHave:
      "También hay una app para Mac, con su ícono. Instálala una vez con: npx topics-board app install. Después se abre sola con el panel.",
    opened:
      "Se abrió la app. Si no la quieres, usa --no-app, o escribe «app»: false en board.json.",
    notOpened: "No se pudo abrir la app. Ábrela desde Spotlight.",
  },
  link: {
    missing:
      "No se encuentra Tailscale. Instala Tailscale en este equipo y en el teléfono, con la misma cuenta.",
    silent: "Tailscale no responde. Ábrelo y vuelve a intentar.",
    stopped: "Tailscale está apagado en este equipo. Enciéndelo.",
    loggedOut:
      "Tailscale no tiene una sesión en este equipo. Ábrelo y entra con tu cuenta.",
    notReady:
      "Tailscale todavía no está conectado. Espera un poco, o mira en su app si falta algo.",
    noOwner:
      "Tailscale no dice quién es el dueño de este equipo, quizás porque tiene una etiqueta. El panel no podría saber quién entra, así que no se publica.",
    used: (port: number, what: string): string =>
      `Tailscale ya usa el puerto ${port} para otra cosa: ${what}. No se tocó. Quítala de ahí o cambia «port» en board.json.`,
    path: (path: string): string => `algo en «${path}»`,
    terminal: "un tailscale serve abierto en una terminal",
    unknownUse: "algo que el panel no reconoce",
    notAllowed: (url: string): string =>
      `Tu red de Tailscale todavía no permite publicar. Actívalo en ${url} y vuelve a intentar.`,
    unreadable:
      "Tailscale respondió algo que el panel no entiende, así que no se cambió nada. Actualiza topics-board y mira tailscale serve status.",
    notPanel: (port: number): string =>
      `En el puerto ${port} responde otro programa, no el panel, así que no se publicó. Ciérralo o cambia «port» en board.json.`,
    oldName: (name: string, port: number): string =>
      `En Tailscale queda el nombre anterior de este equipo, ${name}, en el puerto ${port}. Ya no lleva al panel. Para borrarlo, vuelve a poner ese nombre en Tailscale, corre tailscale serve --http=${port} off (o --https=${port}, si se publicaba así), pon el nombre de ahora y corre topics-board link. No uses reset, que quita también lo demás que publicas.`,
    failed: (reason: string): string =>
      `Tailscale no pudo hacerlo${reason && `: ${reason}`}.`,
    notKept: (port: number): string =>
      `Tailscale dijo que sí, pero el panel no quedó publicado en el puerto ${port}. Mira tailscale serve status.`,
    stillThere: (port: number): string =>
      `Tailscale sigue publicando el puerto ${port}. Mira tailscale serve status.`,
    notSecured: (reason: string): string =>
      `No se pudo publicar con https, así que sigue con http. ${reason}`,
    noCertificates:
      "La dirección usa http. Es más segura con https: activa los certificados HTTPS de Tailscale en https://login.tailscale.com/admin/dns y corre otra vez topics-board link.",
    oldPortRemoved: (port: number): string =>
      `El panel también estaba publicado en el puerto ${port}, el que usaba antes. Ya no.`,
    oldPortLeft: (port: number, command: string): string =>
      `El panel sigue publicado en el puerto ${port}, el que usaba antes, y no se pudo quitar. Quítalo con ${command}.`,
    oldPortUsed: (port: number, command: string): string =>
      `En el puerto ${port}, que el panel publicaba antes, ahora responde otro programa, y tu red de Tailscale lo ve. No se tocó. Si no lo quieres, quítalo con ${command}.`,
    oldPortMaybe: (port: number, command: string): string =>
      `Tailscale también publica el puerto ${port}, donde ahora no responde nada. No se tocó, porque puede ser tuyo. Si es de un panel anterior, quítalo con ${command}.`,
    later:
      "Queda activado: si el panel está abierto, se publicará solo cuando se pueda. Para desactivarlo: topics-board link --off.",
    phone: (url: string): string => `En el teléfono: ${url}`,
    done: (url: string): string => `Panel en ${url}`,
    doneFor: (repo: string, url: string): string => `${repo} en ${url}`,
    unknownRepo: (repo: string): string =>
      `${repo} no está en el panel. Súmalo con agent-kitchen apply en ese repo.`,
    howTo:
      "Ábrelo en el teléfono, con Tailscale encendido y tu misma cuenta. En el iPhone: Compartir y «Agregar a inicio».",
    notRunning:
      "El panel no está abierto ahora, así que la dirección todavía no responde. Ábrelo con topics-board serve, o déjalo en segundo plano con topics-board on.",
    off: {
      removed: (port: number): string =>
        `El panel ya no se publica en el puerto ${port}. Lo demás que publicas sigue igual.`,
      none: (): string =>
        "El panel no estaba publicado. Queda desactivado en board.json.",
      renamed: (port: number): string =>
        `Queda desactivado en board.json. En el puerto ${port} solo está el nombre anterior de este equipo, que no se tocó.`,
      other: (port: number): string =>
        `Queda desactivado en board.json. En el puerto ${port} Tailscale publica otra cosa, que no se tocó.`,
    },
  },
  service: {
    onlyMac:
      "El segundo plano es solo para macOS. En este sistema abre el panel con topics-board serve.",
    noRuntime:
      "No se encuentra un Node 20 o posterior, ni Bun, que funcione fuera de un proyecto. Instala uno, por ejemplo con brew install node, y vuelve a intentar.",
    noLaunchctl: "No se encuentra launchctl, que es parte de macOS.",
    launchd: (reason: string): string =>
      `macOS no pudo hacerlo (${reason}). Mira si topics-board está desactivado en Ajustes del Sistema, General, Ítems de inicio, y vuelve a intentar.`,
    incomplete: (file: string): string =>
      `El paquete de topics-board está incompleto: falta ${file}. Instálalo de nuevo.`,
    notOurs: (file: string): string =>
      `Ya hay algo con el nombre del panel y no lo puso topics-board: ${file}. No se tocó. Quítalo a mano y vuelve a intentar.`,
    portBusy: (port: number): string =>
      `El puerto ${port} está ocupado, y el panel lo necesita. Si lo tienes abierto en una terminal, ciérralo. Si es otro programa, ciérralo o cambia «port» en board.json. Luego corre topics-board on.`,
    busy: (lock: string): string =>
      `Otro topics-board on u off está corriendo. Espera a que termine; si no hay ninguno, borra la carpeta ${lock}.`,
    disk: (path: string, reason: string): string =>
      `No se pudo trabajar en ${path}: ${reason}.`,
    stopping: (minutes: number): string =>
      `Cerrando el panel que corre. Si está cerrando un tema, espera a que termine: hasta ${minutes} minutos.`,
    waiting: (seconds: number): string =>
      `Esperando a que el panel responda: hasta ${seconds} segundos.`,
    restoring: "No funcionó. Volviendo a lo que había.",
    finishing:
      "Terminando el cambio de versión, para no dejar el panel cerrado. Después termina este comando.",
    edited: (file: string): string =>
      `${file} tenía cambios hechos a mano, y se reemplazó entero.`,
    restored: (version: string): string =>
      `Se deshizo la instalación, y corre otra vez la versión ${version}.`,
    notRestored: (log: string): string =>
      `Se intentó volver a la versión anterior, pero el panel no responde. Ahora no corre ninguna. Mira ${log} y corre otra vez topics-board on.`,
    nothingLeft: "El panel no quedó en segundo plano.",
    asBefore:
      "Se deshizo la instalación. El servicio que había sigue instalado y detenido, como antes.",
    notStarted: (log: string, said: string): string =>
      `El panel nuevo no responde.
${
  said === ""
    ? "No escribió nada"
    : `Dice:
${said}
Más`
} en ${log}`,
    installed: (version: string, port: number, page: string): string =>
      `Listo: topics-board ${version} quedó en segundo plano, en http://127.0.0.1:${port}${page}`,
    versioned: (names: string[]): string =>
      `Solo se encontró en una carpeta de su versión: ${names.join(", ")}. Si lo actualizas, corre otra vez topics-board on.`,
    missing: (names: string[]): string =>
      `No se encuentra: ${names.join(", ")}. Si los instalas después, corre otra vez topics-board on.`,
    otherSettings: (file: string): string =>
      `El servicio no ve XDG_CONFIG_HOME, así que usa la configuración de ${file}.`,
    badClaude: (folder: string): string =>
      `CLAUDE_CONFIG_DIR dice «${folder}», que no es la ruta completa de una carpeta que exista, así que el servicio usa ~/.claude. Corrígela y corre otra vez topics-board on.`,
    claude: (folder: string): string => `Carpeta de Claude: ${folder}`,
    next: "Sigue corriendo hasta que lo apagues con topics-board off (o board:off en tu repo) o reinicies el Mac. No arranca solo.",
    atLogin:
      "Lo dejó una versión anterior y arranca con tu sesión. Para que no: topics-board on, o topics-board off para apagarlo.",
    inTerminal: "Hay uno abierto en una terminal: se cierra ahí, con Ctrl-C.",
    removed: "El panel quedó apagado. Se borró su copia del programa.",
    linkStays:
      "Si lo publicaste para el teléfono, eso sigue. Para quitarlo: topics-board link --off.",
    notInstalled:
      "El panel no está en segundo plano. Se deja con topics-board on.",
    version: (version: string): string => `Versión instalada: ${version}`,
    running: "Segundo plano: corriendo",
    stopped: "Segundo plano: apagado",
    lastExit: (code: string): string => `Última salida: ${code}`,
    port: (port: number, version: string | null): string =>
      `Puerto: ${port}, ${version === null ? "sin respuesta" : `responde la versión ${version}`}`,
    link: (url: string | null): string =>
      `Teléfono: ${url ?? "sin publicar. Se publica con topics-board link"}`,
    noLink: (reason: string): string => `Teléfono: ${reason}`,
    log: (file: string): string => `Registro: ${file}`,
    program: (name: string, file: string | null): string =>
      `${name}: ${file ?? "no se encuentra"}`,
    ghReady: "gh tiene sesión: el servicio puede leer GitHub.",
    ghNotReady:
      "gh no pudo confirmar su sesión como la ve el servicio, que no usa las variables de tu terminal. Revisa la conexión, o entra con gh auth login.",
  },
  expected: {
    integer: (min: number, max: number): string =>
      `un número entero de ${min} a ${max}`,
    oneOf: (values: readonly string[]): string =>
      `uno de estos: ${values.map((value) => `"${value}"`).join(", ")}`,
    boolean: "true o false",
    object: "un objeto",
    repo: (key: string): string =>
      `un objeto con cada repo por su nombre completo, como "acme/widgets", y no "${key}"`,
    path: "una ruta absoluta o que empiece con ~/",
  },
};
