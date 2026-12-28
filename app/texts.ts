/** @file Every text of the Mac app, in Spanish. */

/** Each one by where it is seen. */
export const texts = {
  name: "Topics Board",
  offline: {
    retrying: "Cuando responda, se abre solo.",
    start: "Iniciar el panel",
    down: {
      title: "El panel no responde",
      text: "Puede que esté apagado. Tus temas y tus sesiones siguen igual.",
    },
    starting: {
      title: "Iniciando el panel…",
      text: "Toma unos segundos.",
    },
    "no-service": {
      title: "El panel no parte solo en este Mac",
      text: "Para iniciarlo desde aquí, corre esto una vez en la terminal: topics-board service install",
    },
    failed: {
      title: "No se pudo iniciar el panel",
      text: "Vuelve a intentar. Si sigue igual, corre esto en la terminal: topics-board service install",
    },
    other: {
      title: "Ese puerto lo usa otro programa",
      text: "Donde debería estar el panel responde otra cosa. Ciérralo, o cambia «port» en board.json.",
    },
    settings: {
      title: "No se pueden leer los ajustes",
    },
  },
  menu: {
    about: "Acerca de Topics Board",
    services: "Servicios",
    hide: "Ocultar Topics Board",
    hideOthers: "Ocultar otros",
    unhide: "Mostrar todo",
    quit: "Salir de Topics Board",
    edit: "Edición",
    undo: "Deshacer",
    redo: "Rehacer",
    cut: "Cortar",
    copy: "Copiar",
    paste: "Pegar",
    selectAll: "Seleccionar todo",
    view: "Visualización",
    reload: "Recargar",
    actualSize: "Tamaño real",
    zoomIn: "Acercar",
    zoomOut: "Alejar",
    fullScreen: "Pantalla completa",
    window: "Ventana",
    minimize: "Minimizar",
    zoom: "Zoom",
    close: "Cerrar ventana",
    front: "Traer todo al frente",
  },
};
