import type {
  ContactChannel,
  LearningEntry,
  Reply,
  ReplyOutcome,
  Request,
  RequestStatus,
  ScenarioType,
  StatusHistoryEntry,
} from '../types';

export const BACKUP_FORMAT = 'il-consumer-agent-backup';
export const BACKUP_VERSION = 1;
export const MAX_BACKUP_BYTES = 10 * 1024 * 1024;

export interface Backup {
  format: typeof BACKUP_FORMAT;
  version: typeof BACKUP_VERSION;
  exportedAt: string;
  requests: Request[];
  learning: LearningEntry[];
}

export class BackupError extends Error {
  readonly path?: string;

  constructor(message: string, path?: string) {
    super(path ? `${message} (${path})` : message);
    this.name = 'BackupError';
    this.path = path;
  }
}

type Obj = Record<string, unknown>;

const STATUSES: Record<RequestStatus, true> = {
  draft: true, sent: true, awaiting_reply: true, replied: true,
  escalated: true, resolved: true, verified: true, closed: true,
};
const SCENARIOS: Record<ScenarioType, true> = {
  cancellation: true, wrong_charge: true, unresolved_fault: true, other: true,
};
const CHANNELS: Record<ContactChannel['type'], true> = {
  email: true, webform: true, whatsapp: true, chat: true,
  phone: true, fax: true, app: true,
};
const OUTCOMES: Record<ReplyOutcome, true> = {
  resolved: true, partial_resolution: true, rejected: true,
  needs_more_info: true, escalated_by_company: true, pending: true,
};
const SENTIMENTS: Record<NonNullable<Reply['sentiment']>, true> = {
  positive: true, neutral: true, negative: true,
};

function fail(path: string): never {
  throw new BackupError('קובץ הגיבוי מכיל נתון חסר או לא תקין', path);
}

function object(value: unknown, path: string): Obj {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return fail(path);
  }
  return value as Obj;
}

function array(value: unknown, path: string): unknown[] {
  return Array.isArray(value) ? value : fail(path);
}

function string(value: unknown, path: string, nonEmpty = false): string {
  if (typeof value !== 'string' || (nonEmpty && value.trim() === '')) {
    return fail(path);
  }
  return value;
}

function number(
  value: unknown,
  path: string,
  options: { integer?: boolean; nonNegative?: boolean } = {},
): number {
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    (options.integer && !Number.isInteger(value)) ||
    (options.nonNegative && value < 0)
  ) {
    return fail(path);
  }
  return value;
}

function oneOf<T extends string>(
  value: unknown,
  allowed: Record<T, true>,
  path: string,
): T {
  if (typeof value !== 'string' || !Object.hasOwn(allowed, value)) {
    return fail(path);
  }
  return value as T;
}

function dateTime(value: unknown, path: string): string {
  if (typeof value !== 'string') return fail(path);
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(Z|[+-]\d{2}:?\d{2})$/.exec(value);
  if (!match) return fail(path);

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const calendar = new Date(0);
  calendar.setUTCFullYear(year, month - 1, day);
  if (
    month < 1 || month > 12 ||
    calendar.getUTCFullYear() !== year ||
    calendar.getUTCMonth() !== month - 1 ||
    calendar.getUTCDate() !== day ||
    Number(match[4]) > 23 ||
    Number(match[5]) > 59 ||
    Number(match[6] ?? '0') > 59 ||
    !Number.isFinite(Date.parse(value))
  ) {
    return fail(path);
  }
  return value;
}

function parseReply(value: unknown, path: string): Reply {
  const v = object(value, path);
  const reply: Reply = {
    id: string(v.id, `${path}.id`, true),
    content: string(v.content, `${path}.content`),
    receivedAt: dateTime(v.receivedAt, `${path}.receivedAt`),
    channel: oneOf(v.channel, CHANNELS, `${path}.channel`),
    responseTimeDays: number(v.responseTimeDays, `${path}.responseTimeDays`),
  };
  if (v.outcome !== undefined) reply.outcome = oneOf(v.outcome, OUTCOMES, `${path}.outcome`);
  if (v.sentiment !== undefined) reply.sentiment = oneOf(v.sentiment, SENTIMENTS, `${path}.sentiment`);
  return reply;
}

function parseHistory(value: unknown, path: string): StatusHistoryEntry {
  const v = object(value, path);
  const entry: StatusHistoryEntry = {
    status: oneOf(v.status, STATUSES, `${path}.status`),
    timestamp: dateTime(v.timestamp, `${path}.timestamp`),
  };
  if (v.notes !== undefined) entry.notes = string(v.notes, `${path}.notes`);
  return entry;
}

function parseRequest(value: unknown, path: string): Request {
  const v = object(value, path);
  const request: Request = {
    id: string(v.id, `${path}.id`, true),
    // Keep ids of companies that are no longer in the knowledge base; the UI
    // falls back to displaying the id rather than losing the user's history.
    companyId: string(v.companyId, `${path}.companyId`, true),
    scenario: oneOf(v.scenario, SCENARIOS, `${path}.scenario`),
    userDescription: string(v.userDescription, `${path}.userDescription`),
    draftContent: string(v.draftContent, `${path}.draftContent`),
    draftContentHe: string(v.draftContentHe, `${path}.draftContentHe`),
    status: oneOf(v.status, STATUSES, `${path}.status`),
    currentEscalationLevel: number(v.currentEscalationLevel, `${path}.currentEscalationLevel`, {
      integer: true, nonNegative: true,
    }),
    createdAt: dateTime(v.createdAt, `${path}.createdAt`),
    updatedAt: dateTime(v.updatedAt, `${path}.updatedAt`),
    replies: array(v.replies, `${path}.replies`).map((r, i) => parseReply(r, `${path}.replies[${i}]`)),
    statusHistory: array(v.statusHistory, `${path}.statusHistory`)
      .map((h, i) => parseHistory(h, `${path}.statusHistory[${i}]`)),
    tags: array(v.tags, `${path}.tags`).map((t, i) => string(t, `${path}.tags[${i}]`)),
    costEstimate: number(v.costEstimate, `${path}.costEstimate`, { nonNegative: true }),
  };
  if (v.sentAt !== undefined) request.sentAt = dateTime(v.sentAt, `${path}.sentAt`);
  if (v.slaDeadline !== undefined) request.slaDeadline = dateTime(v.slaDeadline, `${path}.slaDeadline`);

  const replyIds = new Set<string>();
  request.replies.forEach((reply, i) => {
    if (replyIds.has(reply.id)) {
      throw new BackupError('קובץ הגיבוי מכיל תגובות כפולות', `${path}.replies[${i}].id`);
    }
    replyIds.add(reply.id);
  });
  return request;
}

function parseLearning(value: unknown, path: string): LearningEntry {
  const v = object(value, path);
  const entry: LearningEntry = {
    companyId: string(v.companyId, `${path}.companyId`, true),
    scenario: oneOf(v.scenario, SCENARIOS, `${path}.scenario`),
    outcome: oneOf(v.outcome, OUTCOMES, `${path}.outcome`),
    responseTimeDays: number(v.responseTimeDays, `${path}.responseTimeDays`),
    escalationLevel: number(v.escalationLevel, `${path}.escalationLevel`),
    effectiveChannel: oneOf(v.effectiveChannel, CHANNELS, `${path}.effectiveChannel`),
    effectiveArguments: array(v.effectiveArguments, `${path}.effectiveArguments`)
      .map((a, i) => string(a, `${path}.effectiveArguments[${i}]`)),
    timestamp: dateTime(v.timestamp, `${path}.timestamp`),
  };
  if (v.requestId !== undefined) entry.requestId = string(v.requestId, `${path}.requestId`);
  return entry;
}

export function serializeBackup(
  requests: readonly Request[],
  learning: readonly LearningEntry[],
  now: Date = new Date(),
): string {
  const backup: Backup = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: now.toISOString(),
    requests: [...requests],
    learning: [...learning],
  };
  return JSON.stringify(backup, null, 2);
}

/** Parse and validate the whole backup. Any invalid record rejects the file. */
export function parseBackup(text: string): Backup {
  if (new TextEncoder().encode(text).length > MAX_BACKUP_BYTES) {
    throw new BackupError('קובץ הגיבוי גדול מדי (עד 10 MB)');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw new BackupError('לא ניתן לקרוא את הקובץ: זהו אינו קובץ JSON תקין');
  }

  if (
    typeof parsed !== 'object' || parsed === null || Array.isArray(parsed) ||
    (parsed as Obj).format !== BACKUP_FORMAT
  ) {
    throw new BackupError('הקובץ אינו גיבוי של סוכן הצרכן');
  }

  const v = parsed as Obj;
  if (v.version !== BACKUP_VERSION) {
    throw new BackupError('גרסת קובץ הגיבוי אינה נתמכת');
  }

  const ids = new Set<string>();
  const requests = array(v.requests, 'requests').map((value, i) => {
    const request = parseRequest(value, `requests[${i}]`);
    if (ids.has(request.id)) {
      throw new BackupError('קובץ הגיבוי מכיל בקשות כפולות', `requests[${i}].id`);
    }
    ids.add(request.id);
    return request;
  });

  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: dateTime(v.exportedAt, 'exportedAt'),
    requests,
    learning: array(v.learning, 'learning').map((value, i) => parseLearning(value, `learning[${i}]`)),
  };
}

export interface MergedRequests {
  requests: Request[];
  added: number;
  updated: number;
  skipped: number;
}

/**
 * Non-destructive merge by request id. The newer version wins; on equal
 * timestamps the local version is kept. Local requests are never deleted.
 */
export function mergeRequests(
  current: readonly Request[],
  incoming: readonly Request[],
): MergedRequests {
  const requests = [...current];
  const positions = new Map(requests.map((r, i) => [r.id, i]));
  let added = 0;
  let updated = 0;
  let skipped = 0;

  for (const request of incoming) {
    const position = positions.get(request.id);
    if (position === undefined) {
      positions.set(request.id, requests.length);
      requests.push(request);
      added++;
    } else if (Date.parse(request.updatedAt) > Date.parse(requests[position].updatedAt)) {
      requests[position] = request;
      updated++;
    } else {
      skipped++;
    }
  }
  return { requests, added, updated, skipped };
}

function legacyKey(e: LearningEntry): string {
  return JSON.stringify([
    'legacy', e.companyId, e.scenario, e.outcome, e.responseTimeDays,
    e.escalationLevel, e.effectiveChannel, e.effectiveArguments, e.timestamp,
  ]);
}

function learningKey(e: LearningEntry): string {
  return e.requestId !== undefined ? JSON.stringify(['request', e.requestId]) : legacyKey(e);
}

/** One outcome per request: the latest recorded outcome wins. */
export function mergeLearning(
  current: readonly LearningEntry[],
  incoming: readonly LearningEntry[],
): { learning: LearningEntry[]; changed: number } {
  const learning = [...current];
  const positions = new Map(learning.map((e, i) => [learningKey(e), i]));
  let changed = 0;

  for (const entry of incoming) {
    const key = learningKey(entry);
    const position = positions.get(key);
    if (position === undefined) {
      positions.set(key, learning.length);
      learning.push(entry);
      changed++;
    } else if (
      entry.requestId !== undefined &&
      Date.parse(entry.timestamp) > Date.parse(learning[position].timestamp)
    ) {
      learning[position] = entry;
      changed++;
    }
  }
  return { learning, changed };
}
