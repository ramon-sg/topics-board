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
