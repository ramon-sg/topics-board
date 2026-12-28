/** @file Runs something one at a time, however many ask for it. */

/** One thing that is never done twice at once. */
export class Turns<T> {
  readonly #body: () => Promise<T>;

  #running: Promise<T> | null = null;

  #next: Promise<T> | null = null;

  constructor(body: () => Promise<T>) {
    this.#body = body;
  }

  /**
   * Whether it is being done now.
   * @returns True if so.
   */
  get isRunning(): boolean {
    return this.#running !== null;
  }

  /**
   * Joins the one going on or, without one, starts it.
   * @returns What it gives.
   * @example await turns.shared()
   */
  async shared(): Promise<T> {
    return this.#running ?? this.#start();
  }

  /**
   * Waits for the one going on and then does it again, once for all who ask meanwhile.
   * @returns What one that started after this call gives.
   * @example await turns.fresh()
   */
  async fresh(): Promise<T> {
    if (this.#running === null) return this.#start();
    this.#next ??= this.#after();

    return this.#next;
  }

  /**
   * Starts it when nobody is doing it.
   * @returns What it gives.
   */
  async #after(): Promise<T> {
    while (this.#running !== null) {
      try {
        // oxlint-disable-next-line eslint/no-await-in-loop -- one at a time
        await this.#running;
      } catch {
        // NOTE: whoever asked for that one is told.
      }
    }

    this.#next = null;

    return this.#start();
  }

  /**
   * Starts it.
   * @returns What it gives.
   */
  async #start(): Promise<T> {
    this.#running = this.#run();

    return this.#running;
  }

  /**
   * Does it and leaves the turn.
   * @returns What it gives.
   */
  async #run(): Promise<T> {
    // NOTE: so a body that ends at once does not end before it is written down as running.
    await Promise.resolve();
    try {
      return await this.#body();
    } finally {
      this.#running = null;
    }
  }
}
