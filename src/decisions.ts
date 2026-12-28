/**
 * @file What was decided in a topic, as the `issue-flow` of its main repo reads it from
 * GitHub. It is kept for a moment, while its PRs do not change.
 */
import type { Card } from "./board.js";
import { withoutHome } from "./home.js";
import { HttpError, STATUS } from "./http.js";
import { isBefore, issueFlow } from "./issue-flow.js";
import { listOf, object, oneOf, orNull, ShapeError, text } from "./json.js";
import { messages } from "./messages.js";
import { findPlaces, listTopics, type BoardInput } from "./places.js";
import { withoutPaths } from "./problems.js";
import type { Programs } from "./programs.js";
import { reasonOf } from "./repos.js";
import { run } from "./run.js";
import { assertId } from "./terminal.js";

/** Something decided while a topic was worked on. Every text is anyone's. */
export interface Decision {
  title: string;
  /** What it puts at risk; null if it does not say. */
  risk: string | null;
  decidedBy: string;
  source: string;
  discarded: string | null;
  text: string;
}

/** The decisions of a topic. */
export interface Decisions {
  /** Whether they are of the branch of its open PR or are already merged. */
  source: "branch" | "base";
  /** In the order they are written. */
  decisions: Decision[];
}

/** The first version of `issue-flow` that gives them, and of its data. */
const OLDEST = "0.11.0";
const DATA_VERSION = 3;

const LIMITS = { timeoutMs: 45_000, maxBytes: 4_000_000 };

/** How long they are kept. */
const KEEP_MS = 60_000;

/** How many topics are kept at once. */
const MAX_KEPT = 50;

/**
 * Checks what `issue-flow` gave.
 * @param output - What it wrote.
 * @param id - The topic that was asked for.
 * @returns Only what the page uses.
 * @throws Error if it is not the JSON it should be.
 * @example decisionsOf(stdout, "list").decisions
 */
export function decisionsOf(output: string, id: string): Decisions {
  const data = object(JSON.parse(output), "");
  if (data.dataVersion !== DATA_VERSION) throw new ShapeError("dataVersion");
  if (data.topic !== id) throw new ShapeError("topic");

  return {
    source: oneOf(["branch", "base"])(data.source, "source"),
    decisions: listOf((value, at): Decision => {
      const one = object(value, at);

      return {
        title: text(one.title, `${at}.title`),
        risk: orNull(text)(one.risk, `${at}.risk`),
        decidedBy: text(one.decidedBy, `${at}.decidedBy`),
        source: text(one.source, `${at}.source`),
        discarded: orNull(text)(one.discarded, `${at}.discarded`),
        text: text(one.text, `${at}.text`),
      };
    })(data.decisions, "decisions"),
  };
}

/**
 * Asks `issue-flow` for the decisions of a topic.
 * @param card - The topic.
 * @param input - What was read last, which says where its main repo is.
 * @param programs - How to run it.
 * @returns Them.
 * @throws HttpError saying what to do.
 */
async function readDecisions(
  card: Card,
  input: BoardInput,
  programs: Programs,
): Promise<Decisions> {
  assertId(card.id);
  const { old, noRepo, timeout, failed, badShape } = messages.decisions;

  /**
   * The error to answer with.
   * @param message - What happens, for the user.
   * @returns It.
   */
  const refusal = (message: string): HttpError =>
    new HttpError(STATUS.badGateway, withoutPaths(message, input.home));

  const checkout = findPlaces(input).get(card.key)?.mainCheckout;
  if (!checkout) throw refusal(noRepo);
  const flow = await issueFlow(card.mainRepo, checkout, programs);
  if ("problem" in flow) throw refusal(flow.problem);
  if (isBefore(flow.version, OLDEST)) {
    throw refusal(old(card.mainRepo, flow.version, OLDEST));
  }

  const ran = await run(
    flow.file,
    [...flow.args, "topics", "decisions", card.id, "--json"],
    { cwd: checkout, env: programs.env, ...LIMITS },
  );

  if (ran.stopped === "timeout") throw refusal(timeout);
  if (ran.code !== 0) throw refusal(failed(reasonOf(ran.stderr)));

  try {
    return withoutHome(decisionsOf(ran.stdout, card.id), input.home);
  } catch {
    throw refusal(badShape);
  }
}

/** Something kept. */
interface Kept {
  at: number;
  /** When its PRs last changed. */
  stamp: string;
  reading: Promise<Decisions>;
}

/** Reads the decisions of topics and keeps them for a moment. */
export class DecisionReader {
  readonly #programs: Programs;

  readonly #kept = new Map<string, Kept>();

  constructor(programs: Programs) {
    this.#programs = programs;
  }

  /**
   * The decisions of a topic. Those who ask meanwhile share the reading; one that fails is
   * not kept.
   * @param card - The topic.
   * @param input - What was read last.
   * @returns Them.
   * @throws HttpError saying what to do.
   * @example (await reader.of(card, input)).decisions
   */
  async of(card: Card, input: BoardInput): Promise<Decisions> {
    const { key } = card;
    const topic = listTopics(input).find((one) => one.key === key)?.topic;
    const stamp = JSON.stringify(
      topic?.prs.map(({ number, state, updatedAt }) => [
        number,
        state,
        updatedAt,
      ]),
    );

    const known = this.#kept.get(key);
    if (known?.stamp === stamp && Date.now() - known.at < KEEP_MS) {
      return known.reading;
    }

    const reading = readDecisions(card, input, this.#programs);
    const entry = { at: Date.now(), stamp, reading };
    // NOTE: a Map keeps the order they came in: the first one is the oldest.
    this.#kept.delete(key);
    this.#kept.set(key, entry);
    const [oldest] = this.#kept.keys();
    if (this.#kept.size > MAX_KEPT && oldest !== undefined) {
      this.#kept.delete(oldest);
    }

    try {
      return await reading;
    } catch (error) {
      if (this.#kept.get(key) === entry) this.#kept.delete(key);
      throw error;
    }
  }
}
