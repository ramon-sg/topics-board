[English](README.md) · **Español**

# topics-board

Un panel para los temas de [`issue-flow`](https://github.com/ramon-sg/issue-flow), desde tu Mac o tu teléfono. Un tema es un trabajo corto, escrito en unas diez líneas en un repo, que un agente convierte en una issue y un PR. El panel muestra cuáles te esperan, cuáles están en curso y cuáles se pueden empezar. Desde ahí los respondes, los empiezas y los cierras.

<p>
  <img src="docs/images/mac.png" alt="El panel en una ventana del Mac, con tres columnas: Te toca, Trabajando y Por empezar" width="640">
  <img src="docs/images/phone.png" alt="El mismo panel en un teléfono" width="195">
</p>

El panel y sus mensajes están en español. Corre en tu computador: no hay cuenta ni servidor nuestro.

> **Versión inicial.** Los tests pasan en macOS y Linux, pero todavía no se ha usado en el día a día: falta probar en un equipo real el arranque con la sesión, el enlace de Tailscale desde un iPhone, la app instalada, y empezar y cerrar temas de verdad.

## Qué necesita

- **macOS.** En Linux corren `serve` y `link`, pero no `service` ni `app`, y para empezar un tema hace falta cmux o el `open` de macOS, así que ahí el panel sirve para mirar y cerrar.
- **Node 20 o posterior, o Bun.**
- **`git`, y [`gh`](https://cli.github.com) con sesión** (`gh auth login`).
- **[Claude Code](https://code.claude.com)**, que hace el trabajo de cada tema.
- **Repos preparados con [`agent-kitchen`](https://github.com/ramon-sg/agent-kitchen)** (`npx agent-kitchen apply`), con `issue-flow` 0.10.0 o posterior. La ficha de Decisiones necesita 0.11.0.
- **Opcional:** [cmux](https://cmux.com), para abrir cada tema en su propio espacio, y [Tailscale](https://tailscale.com), para usar el panel desde el teléfono.

## Abrirlo una vez

```sh
npm i -g topics-board
topics-board serve
```

Abre <http://127.0.0.1:4790>. Se cierra con Ctrl-C. Si lo corres dentro de un repo del panel, te da la dirección de ese repo. `serve --port 5000` usa otro puerto, solo esa vez.

Cada repo tiene su propia dirección, con solo sus temas y sus avisos: `acme/widgets` está en <http://127.0.0.1:4790/widgets>. Un tema de ese repo que se trabaja en otro también aparece ahí. Si hay varios repos, tocas el nombre de arriba para cambiar; <http://127.0.0.1:4790> abre el último que viste. Lo que comparten es el programa y el límite de temas a la vez en ese Mac.

El panel conoce los repos que están en `board.json`. `npx agent-kitchen apply` suma el repo donde lo corres. Para hacerlo a mano, corre esto en su checkout, con la versión de `issue-flow` de ese repo:

```sh
npx @ramon-sg/issue-flow@0.10.0 topics setup      # una vez por repo: lo deja listo para los temas
npx @ramon-sg/issue-flow@0.10.0 topics register   # una vez por equipo: anota dónde está el repo
```

## Dejarlo siempre abierto

Es opcional: queda en segundo plano, sin tomar una terminal.

```sh
topics-board service install   # arranca con la sesión de tu Mac, y ahora
topics-board service status    # cómo va, y dónde está su registro
topics-board service remove    # lo deshace
```

- Corre desde una copia propia, en `~/Library/Application Support/topics-board`. Después de actualizar `topics-board`, corre otra vez `service install`. Si la versión nueva no arranca, vuelve la anterior.
- Si el panel se cae, macOS lo abre de nuevo.
- Si usas `CLAUDE_CONFIG_DIR`, corre `service install` en una terminal que lo tenga: el panel y los agentes que abre usan esa carpeta. Si después cambia, instálalo otra vez.
- Para cambiar el puerto: `topics-board link --off`, edita `port` en `board.json`, y después otra vez `service install` y `link`. Si olvidas el primer paso, los otros dos quitan el panel del puerto anterior, o te dan el comando si no pueden saber que era el panel.

## Abrirlo desde el iPhone

Necesitas Tailscale en el Mac y en el iPhone, con la misma cuenta, y iOS 16.4 o posterior.

1. En el Mac, corre `topics-board link`. Muestra la dirección y un QR. Si tu red de Tailscale todavía no permite publicar, te da la página para activarlo.
2. Escanea el QR con el iPhone y ábrelo en Safari.
3. Toca Compartir y después «Agregar a inicio». El ícono lleva el nombre del repo y abre ese repo: agrega uno por cada repo que quieras tener a mano.

`topics-board link --repo acme/widgets` muestra solo la dirección y el QR de ese repo.

**Usa `https` si puedes.** Activa los certificados HTTPS en la [página de DNS de Tailscale](https://login.tailscale.com/admin/dns) y corre otra vez `topics-board link`. Si ya tenías el panel en el iPhone con `http`, borra ese ícono y agrega el nuevo. El nombre de tu Mac en Tailscale quedará en los registros públicos de certificados, que cualquiera puede leer: si dice algo que no quieres mostrar, cámbialo antes. Sin certificados el panel se publica con `http`, con [este límite](#seguridad-y-límites).

La dirección no cambia, y también está en los Ajustes del panel. Responde mientras el Mac esté encendido y el panel abierto. `topics-board link --off` deja de publicarlo, y lo demás que publicas con Tailscale queda como estaba.

## La app para Mac

```sh
topics-board app install   # la arma y la deja en ~/Applications
topics-board app remove    # la borra, con sus datos
```

«Topics Board» es una ventana pequeña con el mismo panel, que abre el último repo que viste. En el Dock muestra cuántos temas de ese repo te esperan. No reemplaza al panel: necesita `serve` o `service install`.

- **Tamaño:** descarga unos 120 MB y ocupa unos 250 MB. Armarla necesita 2 GB libres, macOS 13 o posterior, y Node 22.12 o posterior con npm, aunque uses Bun.
- **El botón rojo la oculta**; ⌘Q la cierra. Ciérrala antes de instalarla de nuevo o de quitarla.
- **Lee menos cuando está oculta.** Mientras miras, el panel lee GitHub cada minuto y tu Mac cada 5 segundos. Un minuto después de ocultar la ventana, baja a cada 5 minutos y cada 30 segundos. Sin ninguna página ni la app abierta, no lee nada.

## Ajustes

Están en `~/.config/agent-kitchen/board.json` en cada equipo (o bajo `XDG_CONFIG_HOME`), y nunca van a un repo. `issue-flow` también escribe ahí.

```json
{
  "slots": 10,
  "port": 4790,
  "terminal": "auto",
  "tailscale": false,
  "startAtLogin": false,
  "repos": {
    "acme/widgets": { "path": "~/Projects/widgets", "permissions": "auto" }
  }
}
```

| Clave                 | Qué es                                                                         | Cómo se cambia                                  |
| --------------------- | ------------------------------------------------------------------------------ | ----------------------------------------------- |
| `slots`               | Cuántos temas a la vez, de 1 a 20                                              | En el panel                                     |
| `terminal`            | `cmux`, `default` (la del Mac) o `auto`: cmux si responde y, si no, la del Mac | En el panel                                     |
| `port`                | De 1024 a 65535                                                                | A mano, [como arriba](#dejarlo-siempre-abierto) |
| `tailscale`           | Si está publicado para tu teléfono                                             | `link` y `link --off`                           |
| `startAtLogin`        | Si arranca con tu sesión                                                       | `service install` y `remove`                    |
| `repos.*.path`        | Dónde está el repo                                                             | `issue-flow topics register`                    |
| `repos.*.permissions` | Cuánto puede hacer Claude ahí sin preguntar: `auto` o `free`                   | Solo a mano                                     |

**`permissions`:** con `auto`, Claude trabaja con los límites que `claude-repo-guard` pone en ese repo; sin el guard, el panel no empieza temas ahí. Con `"free"`, Claude corre sin sandbox y no pregunta nada: puede hacer todo lo que tú puedes hacer en ese equipo. Por eso no se puede cambiar desde la página.

## Cerrar un tema

Cuando un tema terminó, casi siempre porque su PR se mergeó, el panel ofrece cerrarlo. Primero muestra los archivos ignorados que se perderían. Si confirmas:

1. termina Claude y todo lo demás que corre en el worktree del tema;
2. borra el worktree, **con los archivos que git ignora, como `.env`**;
3. cierra su terminal de cmux.

No borra el worktree, y dice por qué, si:

- tiene cambios sin commitear, un merge o rebase a medias, un submódulo u otro repo dentro;
- tiene commits que no están en GitHub;
- una sesión de Claude ahí está trabajando o espera una respuesta;
- lo tiene una sesión abierta fuera del panel, alguien lo bloqueó a mano, o el propio panel corre dentro de él;
- algo de eso no se puede comprobar.

Tampoco toma como del tema el worktree de una rama que se queda: la rama por defecto del repo, las de nombres como `develop` o `release/…`, la de los PRs de dos temas, o una con commits subidos después del merge.

## Quitar todo

En este orden:

1. `topics-board link --off`, con Tailscale encendido, y borra el ícono del iPhone.
2. Cierra la app con ⌘Q y corre `topics-board app remove`.
3. `topics-board service remove`.
4. `npm rm -g topics-board`.
5. Lo que queda: `rm -rf ~/.cache/topics-board ~/Library/Logs/topics-board`.
6. `~/.config/agent-kitchen/board.json`, solo si ya no usas `issue-flow topics`: también guarda dónde están tus repos.

Tus repos, worktrees y sesiones abiertas quedan como están.

## Seguridad y límites

**Quién entra**

- **Quien use este Mac puede abrir el panel, sin contraseña,** y también cualquier programa que corra en él. Úsalo solo en un Mac que no compartes.
- Desde tu red de Tailscale solo entra la cuenta dueña del Mac. Con certificados la dirección es `https`.
- **Sin certificados es `http`.** Entre tus equipos viaja dentro del cifrado de Tailscale, pero nada prueba quién responde: si la abres con Tailscale apagado en una red ajena, alguien ahí podría responder en su lugar.
- Escucha solo en `127.0.0.1` y nunca usa Funnel de Tailscale, que lo abriría a internet. No actives Funnel en su puerto.

**Lo que no puede ver**

- Al cerrar reconoce a Claude por su programa. Un Claude iniciado como `node cli.js` desde su propia carpeta, o desde una copia con otro nombre, no se reconoce, y puede terminarse como cualquier otro proceso, aunque esté trabajando.
- Un repo bare dentro de una carpeta ignorada se borra con el worktree.
- Los checkouts de paquetes de Swift pueden hacer que un worktree siempre parezca cambiado. En ese caso hay que cerrarlo a mano.
- Si otro computador trabaja en un tema que todavía no tiene PR, el panel no lo sabe.
- Los enlaces de Claude se abren en el navegador, no en la app de Claude.

## Desarrollo

```sh
npm ci
npm test           # compila, empaqueta y corre los tests
npm run dev:page   # la página con datos inventados, en cualquier puerto libre
```

`npm run dev:page -- --scene many` muestra otro caso (`usual`, `many`, `quiet` o `empty`), y `--port 5000` elige el puerto.

## Licencia

[MIT](LICENSE)
