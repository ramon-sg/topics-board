/** @file The menu of the Mac app: only what a window on a page needs. */
import { Menu } from "electron";
import { texts } from "./texts.js";

/**
 * Makes the menu.
 * @returns It, without the tools for developers.
 * @example Menu.setApplicationMenu(menuOf())
 */
export function menuOf(): Menu {
  const { menu } = texts;

  return Menu.buildFromTemplate([
    {
      label: texts.name,
      submenu: [
        { role: "about", label: menu.about },
        { type: "separator" },
        { role: "services", label: menu.services },
        { type: "separator" },
        { role: "hide", label: menu.hide },
        { role: "hideOthers", label: menu.hideOthers },
        { role: "unhide", label: menu.unhide },
        { type: "separator" },
        { role: "quit", label: menu.quit },
      ],
    },
    {
      label: menu.edit,
      submenu: [
        { role: "undo", label: menu.undo },
        { role: "redo", label: menu.redo },
        { type: "separator" },
        { role: "cut", label: menu.cut },
        { role: "copy", label: menu.copy },
        { role: "paste", label: menu.paste },
        { role: "selectAll", label: menu.selectAll },
      ],
    },
    {
      label: menu.view,
      submenu: [
        { role: "reload", label: menu.reload },
        { type: "separator" },
        { role: "resetZoom", label: menu.actualSize },
        { role: "zoomIn", label: menu.zoomIn },
        { role: "zoomOut", label: menu.zoomOut },
        { type: "separator" },
        { role: "togglefullscreen", label: menu.fullScreen },
      ],
    },
    {
      role: "window",
      label: menu.window,
      submenu: [
        { role: "close", label: menu.close },
        { role: "minimize", label: menu.minimize },
        { role: "zoom", label: menu.zoom },
        { type: "separator" },
        { role: "front", label: menu.front },
      ],
    },
  ]);
}
