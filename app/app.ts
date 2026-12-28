/**
 * @file The Mac app: one window on the panel. It has no data of its own but where the window
 * was. The page gets nothing of Electron, and what is not of the panel does not open in it.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  app,
  BrowserWindow,
  Menu,
  nativeTheme,
  protocol,
  screen,
  session,
  shell,
  type Session,
  type WebContents,
} from "electron";
import { readConfig } from "../src/config.js";
import {
  externalTarget,
  isOffline,
  isOwnUrl,
  isStart,
  OFFLINE_HOST,
  SCHEME,
} from "./links.js";
import { menuOf } from "./menu.js";
import { OFFLINE_POLICY, offlinePage, type Trouble } from "./offline.js";
import { placeOf, savedPlace, SMALLEST } from "./place.js";
import { startService } from "./service.js";
import { texts } from "./texts.js";
import { Watch } from "./watch.js";

/** The folder of its data, which `topics-board app remove` deletes. */
const DATA_FOLDER = "com.ramon-sg.topics-board";

/** The only thing the page may ask the system for: to copy the link for the phone. */
const COPY = "clipboard-sanitized-write";

/** The colors of the page, for the moment before it shows. */
const BACKGROUND = { light: "#2145c4", dark: "#0d1846" };

/** How long the panel is waited for after starting it. */
const START_MS = 25_000;

/** How long the window stays still before its place is saved. */
const SETTLE_MS = 500;

/** The code of a load that another one replaced. */
const REPLACED = -3;

/** The files of the app's own page. */
const FILES: Record<string, string> = {
  "/offline.css": "text/css; charset=utf-8",
  "/gabarito.woff2": "font/woff2",
};

const HTML = "text/html; charset=utf-8";

/** How it is started. */
export interface AppOptions {
  /** False to try it without anything on the screen. */
  isVisible?: boolean;
}

/** The window and what it shows. */
class Panel {
  readonly #window: BrowserWindow;

  readonly #watch: Watch;

  readonly #placeFile = join(app.getPath("userData"), "window.json");

  /** The port of the panel; 0 before it is known, which is of no address. */
  #port = 0;

  /** What the app's own page tells; null while the window has the panel. */
  #trouble: Trouble | null = null;

  #isLoaded = false;

  /** Until when the panel is given to start. */
  #startsUntil = 0;

  #isQuitting = false;

  #saving: NodeJS.Timeout | undefined;

  constructor(isVisible: boolean) {
    const [first, ...others] = [
      screen.getPrimaryDisplay(),
      ...screen.getAllDisplays(),
    ].map(({ workArea }) => workArea);

    const { light, dark } = BACKGROUND;
    this.#window = new BrowserWindow({
      ...placeOf(this.#savedPlace(), [
        first ?? screen.getPrimaryDisplay().workArea,
        ...others,
      ]),
      minWidth: SMALLEST.width,
      minHeight: SMALLEST.height,
      show: false,
      title: texts.name,
      backgroundColor: nativeTheme.shouldUseDarkColors ? dark : light,
      webPreferences: {
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webviewTag: false,
        devTools: false,
        spellcheck: false,
      },
    });

    if (isVisible) this.#window.once("ready-to-show", () => this.show());
    this.#followWindow();
    this.#guard(this.#window.webContents);
    serveOwnPage(this.#window.webContents.session, () => this.#trouble);
    this.#watch = new Watch(() => readConfig(process.env).port, {
      up: (port) => this.#up(port),
      down: (trouble) => this.#down(trouble),
      waiting: (count) => app.setBadgeCount(count),
    });

    this.#watch.start();
  }

  /** Brings the window to the front. */
  show(): void {
    if (this.#window.isMinimized()) this.#window.restore();
    this.#window.show();
    this.#window.focus();
  }

  /** Lets the window close for good. */
  quit(): void {
    this.#isQuitting = true;
    this.#savePlace();
    this.#watch.stop();
  }

  /**
   * Whether an address may use what the panel is allowed.
   * @param url - It.
   * @returns True if it is of the panel.
   */
  isOwn(url: string): boolean {
    return isOwnUrl(url, this.#port);
  }

  /**
   * The place that was saved.
   * @returns Null if there is none.
   */
  #savedPlace(): ReturnType<typeof savedPlace> {
    try {
      return savedPlace(readFileSync(this.#placeFile, "utf8"));
    } catch {
      return null;
    }
  }

  /** Saves where the window is. It is not worth an error if it cannot. */
  #savePlace(): void {
    clearTimeout(this.#saving);
    try {
      const place = JSON.stringify(this.#window.getNormalBounds());
      writeFileSync(this.#placeFile, `${place}\n`);
    } catch {
      // NOTE: next time it starts where it was before.
    }
  }

  /** Remembers the place of the window and makes its red button hide it, as in any Mac app. */
  #followWindow(): void {
    const window = this.#window;

    /** Saves the place once it stays still. */
    const saveSoon = (): void => {
      clearTimeout(this.#saving);
      this.#saving = setTimeout(() => this.#savePlace(), SETTLE_MS);
    };

    window.on("resize", saveSoon);
    window.on("move", saveSoon);
    window.on("close", (event) => {
      if (this.#isQuitting) return;
      event.preventDefault();
      if (!window.isFullScreen()) {
        window.hide();

        return;
      }

      // NOTE: hidden in full screen it would leave a black space behind.
      window.once("leave-full-screen", () => window.hide());
      window.setFullScreen(false);
    });
  }

  /**
   * Keeps the window in the panel.
   * @param contents - Of the window.
   */
  #guard(contents: WebContents): void {
    contents.on("will-frame-navigate", (event) => {
      const { url, isMainFrame } = event;
      if (isMainFrame && this.isOwn(url)) return;
      event.preventDefault();
      if (isMainFrame && isStart(url, contents.getURL())) void this.#start();
      else if (isMainFrame) openOutside(url);
    });

    contents.on("will-redirect", (event) => {
      if (!this.isOwn(event.url)) event.preventDefault();
    });

    contents.setWindowOpenHandler(({ url }) => {
      openOutside(url);

      return { action: "deny" };
    });

    contents.on("will-attach-webview", (event) => event.preventDefault());
    contents.on("render-process-gone", (_event, { reason }) => {
      if (reason !== "clean-exit") this.#again();
    });

    contents.on("did-fail-load", (_event, ...[code, , url, isMainFrame]) => {
      if (isMainFrame && code !== REPLACED && !isOffline(url)) this.#again();
    });
  }

  /** Looks for the panel again and loads it, after its page was lost. */
  #again(): void {
    this.#isLoaded = false;
    this.#tell({ why: "down" });
    this.#watch.start();
  }

  /**
   * Shows the panel.
   * @param port - Where it is.
   */
  #up(port: number): void {
    if (this.#isLoaded && this.#port === port) return;
    this.#port = port;
    this.#isLoaded = true;
    this.#trouble = null;
    this.#startsUntil = 0;
    this.#load(`http://127.0.0.1:${port}/`);
  }

  /**
   * Tells that there is no panel. What was told of a try to start it stays.
   * @param trouble - Why.
   */
  #down(trouble: Trouble): void {
    this.#isLoaded = false;
    app.setBadgeCount(0);
    if (trouble.why !== "down") {
      this.#tell(trouble);

      return;
    }

    const told = this.#trouble?.why;
    if (told === "no-service" || told === "failed") return;
    if (told === "starting") {
      if (Date.now() > this.#startsUntil) this.#tell({ why: "failed" });

      return;
    }

    this.#tell(trouble);
  }

  /** Starts the panel, as asked from the app's own page. */
  async #start(): Promise<void> {
    if (this.#trouble?.why === "starting") return;
    this.#startsUntil = Date.now() + START_MS;
    this.#tell({ why: "starting" });
    const why = await startService({
      home: homedir(),
      uid: process.getuid?.() ?? 0,
    });

    // NOTE: the panel may have answered meanwhile.
    if (!this.#isLoaded && why !== "starting") this.#tell({ why });
  }

  /**
   * Shows the app's own page.
   * @param trouble - What it tells. The same again changes nothing.
   */
  #tell(trouble: Trouble): void {
    if (JSON.stringify(trouble) === JSON.stringify(this.#trouble)) return;
    this.#trouble = trouble;
    this.#load(`${SCHEME}://${OFFLINE_HOST}/?why=${trouble.why}`);
  }

  /**
   * Loads an address.
   * @param url - It.
   */
  #load(url: string): void {
    // oxlint-disable-next-line promise/prefer-await-to-then -- `did-fail-load` already tells it
    this.#window.loadURL(url).catch(() => {});
  }
}

/**
 * Opens an address outside, if it is one that may.
 * @param url - It.
 */
function openOutside(url: string): void {
  const target = externalTarget(url);
  // NOTE: those of Claude too. Its app has a scheme, `claude:`, but how it takes the link of
  // NOTE: a session is not documented, so the system decides where the `https` one opens.
  if (target !== null) void shell.openExternal(target.url);
}

/**
 * Serves the app's own page and its files.
 * @param own - The session of the window.
 * @param troubleOf - What the page has to tell now.
 */
function serveOwnPage(own: Session, troubleOf: () => Trouble | null): void {
  const template = readFileSync(join(__dirname, "offline.html"), "utf8");
  own.protocol.handle(SCHEME, (request) => {
    const { host, pathname } = new URL(request.url);
    const headers = {
      "Content-Security-Policy": OFFLINE_POLICY,
      "X-Content-Type-Options": "nosniff",
    };

    if (host === OFFLINE_HOST && pathname === "/") {
      const page = offlinePage(template, troubleOf() ?? { why: "down" });

      return new Response(page, {
        headers: { ...headers, "Content-Type": HTML },
      });
    }

    const type = host === OFFLINE_HOST ? FILES[pathname] : undefined;
    if (type === undefined) return new Response(null, { status: 404 });
    try {
      const body = new Uint8Array(readFileSync(join(__dirname, pathname)));

      return new Response(body, {
        headers: { ...headers, "Content-Type": type },
      });
    } catch {
      return new Response(null, { status: 404 });
    }
  });
}

/**
 * Denies everything a page may ask the system for, but copying from the panel.
 * @param own - The session of the window.
 * @param isOwn - Whether an address is of the panel.
 */
function limit(own: Session, isOwn: (url: string) => boolean): void {
  own.setPermissionRequestHandler((_contents, permission, answer, details) => {
    answer(permission === COPY && isOwn(details.requestingUrl));
  });

  own.setPermissionCheckHandler(
    (_contents, permission, origin) => permission === COPY && isOwn(origin),
  );

  own.setDevicePermissionHandler(() => false);
  own.on("will-download", (event) => event.preventDefault());
}

/**
 * Starts the app. A second one only shows the window of the first.
 * @param options - Without them, as a person opens it.
 */
export function startApp(options: AppOptions = {}): void {
  const { isVisible = true } = options;
  const data = join(homedir(), "Library", "Application Support", DATA_FOLDER);
  mkdirSync(data, { recursive: true });
  app.setPath("userData", data);
  if (!app.requestSingleInstanceLock()) {
    app.quit();

    return;
  }

  protocol.registerSchemesAsPrivileged([
    { scheme: SCHEME, privileges: { standard: true, secure: true } },
  ]);

  let panel: Panel | null = null;
  app.on("second-instance", () => panel?.show());
  app.on("activate", () => panel?.show());
  app.on("before-quit", () => panel?.quit());
  // oxlint-disable-next-line promise/prefer-await-to-then -- there is nothing to wait for it
  void app.whenReady().then(() => {
    Menu.setApplicationMenu(menuOf());
    limit(session.defaultSession, (url) => panel?.isOwn(url) ?? false);
    panel = new Panel(isVisible);
  });
}
