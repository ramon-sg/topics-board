/**
 * @file The files of the page. They travel in `bundle/web`, beside the program, and are read
 * once at the start. A request only chooses among these names: no path comes from it.
 */
import { readFileSync } from "node:fs";
import { messages } from "./messages.js";

/** The package lacks a file of the page; the message is for the user. */
export class PackageError extends Error {}

/** Where they are, both from `dist/` and from `bundle/`. */
const FOLDER = new URL("../bundle/web/", import.meta.url);

/** Which file each address gives. To add one, add its line here. */
const FILES: Record<string, string> = {
  "/": "index.html",
  "/app.js": "app.js",
  "/style.css": "style.css",
  "/gabarito.woff2": "gabarito.woff2",
  "/manifest.webmanifest": "manifest.webmanifest",
  "/icon.svg": "icon.svg",
  "/icon-180.png": "icon-180.png",
  "/icon-192.png": "icon-192.png",
  "/icon-512.png": "icon-512.png",
};

/** What each kind of file is served as. */
const TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8",
  css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  json: "application/json; charset=utf-8",
  webmanifest: "application/manifest+json; charset=utf-8",
  svg: "image/svg+xml",
  png: "image/png",
  woff2: "font/woff2",
};

/** A file, ready to be sent. */
export interface PageFile {
  type: string;
  body: Buffer;
}

/**
 * Reads the files of the page.
 * @returns Them, by their address.
 * @throws PackageError if one is missing or nobody knows its type.
 * @example readFiles().get("/")?.type // "text/html; charset=utf-8"
 */
export function readFiles(): ReadonlyMap<string, PageFile> {
  return new Map(
    Object.entries(FILES).map(([address, name]) => {
      const type = TYPES[name.split(".").at(-1) ?? ""];
      if (type === undefined) {
        throw new PackageError(messages.server.incomplete(name));
      }

      try {
        return [address, { type, body: readFileSync(new URL(name, FOLDER)) }];
      } catch {
        throw new PackageError(messages.server.incomplete(name));
      }
    }),
  );
}
