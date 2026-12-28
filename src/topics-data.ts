/**
 * @file The data of `issue-flow topics list --json`, versions 2 and 3, checked by hand. Only
 * what the panel uses is read; keys it does not know are ignored.
 */
import {
  count,
  flag,
  link,
  listOf,
  moment,
  object,
  oneOf,
  orNull,
  text,
  type Reader,
} from "./json.js";

/** The versions of the data the panel reads. Version 3 adds the branch and dates of PRs. */
// oxlint-disable-next-line eslint/no-magic-numbers -- the numbers are what this constant names
export const DATA_VERSIONS = [2, 3] as const;

/** Where a topic stands, as `issue-flow` works it out from GitHub. */
const STATES = [
  "free",
  "blocked",
  "with-issue",
  "in-progress",
  "done",
  "discarded",
  "unread",
] as const;

/** What a PR may ask of the person. */
const ATTENTIONS = ["ready", "blocked"] as const;

/** Where a topic stands. */
export type TopicState = (typeof STATES)[number];

/** The issue of a topic. */
export interface TopicIssue {
  number: number;
  url: string;
  labels: string[];
}

/** A PR that works on the issue of a topic. */
export interface TopicPr {
  number: number;
  url: string;
  state: "OPEN" | "MERGED";
  draft: boolean;
  /** What it asks of the person. */
  attention: (typeof ATTENTIONS)[number] | null;
  /** Null in version 2, as the two dates. */
  branch: string | null;
  updatedAt: string | null;
  mergedAt: string | null;
}

/** A topic and where it stands. */
export interface Topic {
  id: string;
  group: string | null;
  title: string;
  summary: string;
  /** Where the work happens; may not be the repo that lists it. */
  repo: string;
  doneWhen: string;
  state: TopicState;
  issue: TopicIssue | null;
  prs: TopicPr[];
  /** The ids of those it waits for that are not done. */
  waitingFor: string[];
  /** The ids of those not done that wait for it directly. */
  unblocks: string[];
}

/** What a group says to do when in doubt. */
export interface Guidelines {
  prioritize: string;
  sources: string;
  neverConcede: string;
  stopAndAsk: string;
}

/** A folder of topics that together achieve something. */
export interface TopicGroup {
  id: string;
  title: string;
  goal: string;
  outOfScope: string;
  order: string;
  guidelines: Guidelines;
}

/** When a concession is taken up again, and why. */
export type Revisit = { reason: string | null } & (
  | { kind: "topic"; id: string }
  | { kind: "date"; date: string }
  | { kind: "signal"; text: string }
);

/** Something delivered short on purpose. */
export interface Concession {
  slug: string;
  title: string;
  /** An id of the repo that lists it, or `owner/name:id`. */
  topic: string;
  /** 0 if it does not say it. */
  issue: number;
  /** 0 if it does not say it. */
  pr: number;
  status: "open" | "paid";
  today: string;
  complete: string;
  meanwhile: string;
  revisit: Revisit;
  due: boolean;
  /** The repo that holds its file. */
  repo: string;
}

/** Something invented whose two topics are done, so it is still to be connected. */
export interface Stub {
  path: string;
  consumer: string;
  provider: string;
}

/** What `issue-flow` gives of a repo. */
export interface TopicsData {
  dataVersion: (typeof DATA_VERSIONS)[number];
  repo: string;
  groups: TopicGroup[];
  topics: Topic[];
  concessions: Concession[];
  pendingStubs: Stub[];
  /** How many things are badly written in its topics. */
  problems: number;
  /** How many warnings it gave. */
  warnings: number;
}

/**
 * Reads an issue.
 * @param value - What is written there.
 * @param at - Where it is.
 * @returns It.
 */
const issueOf: Reader<TopicIssue> = (value, at) => {
  const { number, url, labels } = object(value, at);

  return {
    number: count(number, `${at}.number`),
    url: link(url, `${at}.url`),
    labels: listOf(text)(labels, `${at}.labels`),
  };
};

/**
 * A reader of the PRs of a version of the data.
 * @param version - Version 2 has no branch nor dates.
 * @returns The reader.
 */
function prOf(version: TopicsData["dataVersion"]): Reader<TopicPr> {
  return (value, at) => {
    const pr = object(value, at);
    const old = version === 2;

    return {
      number: count(pr.number, `${at}.number`),
      url: link(pr.url, `${at}.url`),
      state: oneOf(["OPEN", "MERGED"])(pr.state, `${at}.state`),
      draft: flag(pr.draft, `${at}.draft`),
      attention: orNull(oneOf(ATTENTIONS))(pr.attention, `${at}.attention`),
      branch: old ? null : text(pr.branch, `${at}.branch`),
      updatedAt: old ? null : moment(pr.updatedAt, `${at}.updatedAt`),
      mergedAt: old ? null : orNull(moment)(pr.mergedAt, `${at}.mergedAt`),
    };
  };
}

/**
 * A reader of the topics of a version of the data.
 * @param version - Its PRs depend on it.
 * @returns The reader.
 */
function topicOf(version: TopicsData["dataVersion"]): Reader<Topic> {
  return (value, at) => {
    const topic = object(value, at);

    return {
      id: text(topic.id, `${at}.id`),
      group: orNull(text)(topic.group, `${at}.group`),
      title: text(topic.title, `${at}.title`),
      summary: text(topic.summary, `${at}.summary`),
      repo: text(topic.repo, `${at}.repo`),
      doneWhen: text(topic.doneWhen, `${at}.doneWhen`),
      state: oneOf(STATES)(topic.state, `${at}.state`),
      issue: orNull(issueOf)(topic.issue, `${at}.issue`),
      prs: listOf(prOf(version))(topic.prs, `${at}.prs`),
      waitingFor: listOf(text)(topic.waitingFor, `${at}.waitingFor`),
      unblocks: listOf(text)(topic.unblocks, `${at}.unblocks`),
    };
  };
}

/**
 * Reads a group.
 * @param value - What is written there.
 * @param at - Where it is.
 * @returns It.
 */
const groupOf: Reader<TopicGroup> = (value, at) => {
  const group = object(value, at);
  const inside = `${at}.guidelines`;
  const lines = object(group.guidelines, inside);

  return {
    id: text(group.id, `${at}.id`),
    title: text(group.title, `${at}.title`),
    goal: text(group.goal, `${at}.goal`),
    outOfScope: text(group.outOfScope, `${at}.outOfScope`),
    order: text(group.order, `${at}.order`),
    guidelines: {
      prioritize: text(lines.prioritize, `${inside}.prioritize`),
      sources: text(lines.sources, `${inside}.sources`),
      neverConcede: text(lines.neverConcede, `${inside}.neverConcede`),
      stopAndAsk: text(lines.stopAndAsk, `${inside}.stopAndAsk`),
    },
  };
};

/**
 * Reads when a concession is taken up again.
 * @param value - What is written there.
 * @param at - Where it is.
 * @returns It.
 */
const revisitOf: Reader<Revisit> = (value, at) => {
  const revisit = object(value, at);
  const reason = orNull(text)(revisit.reason ?? null, `${at}.reason`);
  const kinds = ["topic", "date", "signal"] as const;
  const kind = oneOf(kinds)(revisit.kind, `${at}.kind`);
  if (kind === "topic") {
    return { kind, id: text(revisit.id, `${at}.id`), reason };
  }

  if (kind === "date") {
    return { kind, date: text(revisit.date, `${at}.date`), reason };
  }

  return { kind, text: text(revisit.text, `${at}.text`), reason };
};

/**
 * Reads a concession.
 * @param value - What is written there.
 * @param at - Where it is.
 * @returns It.
 */
const concessionOf: Reader<Concession> = (value, at) => {
  const one = object(value, at);

  return {
    slug: text(one.slug, `${at}.slug`),
    title: text(one.title, `${at}.title`),
    topic: text(one.topic, `${at}.topic`),
    issue: count(one.issue, `${at}.issue`),
    pr: count(one.pr, `${at}.pr`),
    status: oneOf(["open", "paid"])(one.status, `${at}.status`),
    today: text(one.today, `${at}.today`),
    complete: text(one.complete, `${at}.complete`),
    meanwhile: text(one.meanwhile, `${at}.meanwhile`),
    revisit: revisitOf(one.revisit, `${at}.revisit`),
    due: flag(one.due, `${at}.due`),
    repo: text(one.repo, `${at}.repo`),
  };
};

/**
 * Reads a stub.
 * @param value - What is written there.
 * @param at - Where it is.
 * @returns It.
 */
const stubOf: Reader<Stub> = (value, at) => {
  const stub = object(value, at);

  return {
    path: text(stub.path, `${at}.path`),
    consumer: text(stub.consumer, `${at}.consumer`),
    provider: text(stub.provider, `${at}.provider`),
  };
};

/**
 * Checks the data of a repo.
 * @param data - The JSON, parsed.
 * @param version - Its version, already known to be one the panel reads.
 * @returns What the panel uses.
 * @throws ShapeError naming the first field that is wrong.
 * @example topicsData(JSON.parse(output), 3).topics
 */
export function topicsData(
  data: Record<string, unknown>,
  version: TopicsData["dataVersion"],
): TopicsData {
  const things = listOf((value: unknown) => value);

  return {
    dataVersion: version,
    repo: text(data.repo, "repo"),
    groups: listOf(groupOf)(data.groups, "groups"),
    topics: listOf(topicOf(version))(data.topics, "topics"),
    concessions: listOf(concessionOf)(data.concessions, "concessions"),
    pendingStubs: listOf(stubOf)(data.pendingStubs, "pendingStubs"),
    problems: things(data.problems, "problems").length,
    warnings: things(data.warnings, "warnings").length,
  };
}
