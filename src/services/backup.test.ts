import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useRequestStore } from '../stores/requestStore';
import type { LearningEntry, Request } from '../types';
import {
  BackupError,
  MAX_BACKUP_BYTES,
  mergeLearning,
  mergeRequests,
  parseBackup,
  serializeBackup,
} from './backup';
import {
  configureLearningStorage,
  createLocalStorage,
  getCompanyStats,
  getLearningEntries,
  LEARNING_STORAGE_KEY,
} from './learning';
import { previewRestore, restoreBackup } from './restoreBackup';

const NOW = new Date('2026-12-29T08:00:00Z');

function request(overrides: Partial<Request> = {}): Request {
  return {
    id: 'r1',
    companyId: 'hot',
    scenario: 'cancellation',
    userDescription: 'אני רוצה לבטל את השירות',
    draftContent: 'בבקשה לבטל',
    draftContentHe: 'בבקשה לבטל',
    status: 'awaiting_reply',
    currentEscalationLevel: 0,
    createdAt: '2026-12-20T10:00:00+02:00',
    updatedAt: '2026-12-20T10:00:00+02:00',
    sentAt: '2026-12-20T10:00:00+02:00',
    slaDeadline: '2026-12-30T10:00:00+02:00',
    replies: [],
    statusHistory: [{ status: 'draft', timestamp: '2026-12-20T10:00:00+02:00' }],
    tags: ['test'],
    costEstimate: 0.5,
    ...overrides,
  };
}

function learning(overrides: Partial<LearningEntry> = {}): LearningEntry {
  return {
    requestId: 'r1',
    companyId: 'hot',
    scenario: 'cancellation',
    outcome: 'resolved',
    responseTimeDays: 2,
    escalationLevel: 0,
    effectiveChannel: 'email',
    effectiveArguments: ['consumer_protection_law'],
    timestamp: '2026-12-22T08:00:00.000Z',
    ...overrides,
  };
}

function file(requests: unknown[], entries: unknown[] = [], extra: Record<string, unknown> = {}): string {
  return JSON.stringify({
    format: 'il-consumer-agent-backup',
    version: 1,
    exportedAt: NOW.toISOString(),
    requests,
    learning: entries,
    ...extra,
  });
}

beforeEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  useRequestStore.setState({ requests: [] });
  configureLearningStorage(createLocalStorage(LEARNING_STORAGE_KEY, localStorage));
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('backup format', () => {
  it('round-trips requests, replies and learning data created by the store', () => {
    const store = useRequestStore.getState();
    const created = store.createRequest({
      companyId: 'cellcom',
      scenario: 'wrong_charge',
      userDescription: 'חיוב כפול',
      draftContent: 'draft',
      draftContentHe: 'טיוטה',
      status: 'draft',
      currentEscalationLevel: 0,
      tags: [],
    });
    store.transitionStatus(created.id, 'sent');
    store.transitionStatus(created.id, 'awaiting_reply', 'waiting');
    store.addReply(created.id, {
      content: 'החיוב תוקן',
      receivedAt: NOW.toISOString(),
      channel: 'email',
      outcome: 'resolved',
      sentiment: 'positive',
    });
    store.recordRequestOutcome(created.id, 'resolved');

    const originalRequests = JSON.parse(JSON.stringify(useRequestStore.getState().requests));
    const originalLearning = JSON.parse(JSON.stringify(getLearningEntries()));
    const text = serializeBackup(useRequestStore.getState().requests, getLearningEntries(), NOW);

    useRequestStore.setState({ requests: [] });
    localStorage.clear();
    configureLearningStorage(createLocalStorage(LEARNING_STORAGE_KEY, localStorage));

    expect(restoreBackup(text)).toEqual({ added: 1, updated: 0, skipped: 0, learningChanged: 1 });
    expect(useRequestStore.getState().requests).toEqual(originalRequests);
    expect(getLearningEntries()).toEqual(originalLearning);
    expect(JSON.parse(localStorage.getItem('il-consumer-agent-requests')!).state.requests).toEqual(originalRequests);
    expect(createLocalStorage(LEARNING_STORAGE_KEY, localStorage).load()).toEqual(originalLearning);
    expect(getCompanyStats('cellcom').successRate).toBe(1);

  });

  it('rehydrates restored requests from browser storage', async () => {
    restoreBackup(file([request()]));
    const saved = localStorage.getItem('il-consumer-agent-requests')!;
    useRequestStore.setState({ requests: [] });
    localStorage.setItem('il-consumer-agent-requests', saved);
    await useRequestStore.persist.rehydrate();
    expect(useRequestStore.getState().requests).toEqual([request()]);
  });

  it('drops unknown fields and accepts a UTF-8 BOM', () => {
    const polluted = JSON.parse(file([{ ...request(), unexpected: true }]));
    const text = '\uFEFF' + JSON.stringify(polluted);
    const parsed = parseBackup(text);
    expect(parsed.requests[0]).toEqual(request());
  });

  it('preserves requests for companies no longer in the knowledge base', () => {
    expect(parseBackup(file([request({ companyId: 'removed-company' })])).requests[0].companyId)
      .toBe('removed-company');
  });

  it.each([
    ['not json', '{broken'],
    ['another JSON file', '{}'],
    ['an array', '[]'],
    ['null', 'null'],
    ['a future version', file([], [], { version: 2 })],
    ['missing learning data', JSON.stringify({
      format: 'il-consumer-agent-backup', version: 1,
      exportedAt: NOW.toISOString(), requests: [],
    })],
  ])('rejects %s', (_name, text) => {
    expect(() => parseBackup(text)).toThrow(BackupError);
  });

  it.each([
    ['unknown status', { status: 'deleted' }, 'requests[1].status'],
    ['inherited enum name', { status: 'toString' }, 'requests[1].status'],
    ['impossible date', { createdAt: '2026-02-30T10:00:00Z' }, 'requests[1].createdAt'],
    ['date without timezone', { updatedAt: '2026-12-20' }, 'requests[1].updatedAt'],
    ['fractional escalation', { currentEscalationLevel: 1.5 }, 'requests[1].currentEscalationLevel'],
    ['negative cost', { costEstimate: -1 }, 'requests[1].costEstimate'],
    ['missing replies', { replies: undefined }, 'requests[1].replies'],
    ['invalid nested reply', { replies: [{ id: 'x' }] }, 'requests[1].replies[0].content'],
  ])('rejects the entire backup on %s', (_name, overrides, path) => {
    useRequestStore.setState({ requests: [request({ id: 'existing' })] });
    const before = localStorage.getItem('il-consumer-agent-requests');
    const text = file(
      [request({ id: 'valid' }), { ...request({ id: 'invalid' }), ...overrides }],
      [learning()],
    );

    let error: unknown;
    try {
      restoreBackup(text);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(BackupError);
    expect((error as BackupError).path).toBe(path);
    expect(useRequestStore.getState().requests.map(r => r.id)).toEqual(['existing']);
    expect(localStorage.getItem('il-consumer-agent-requests')).toBe(before);
    expect(getLearningEntries()).toEqual([]);
  });

  it('rejects duplicate request ids and invalid learning entries', () => {
    expect(() => parseBackup(file([request(), request()]))).toThrow(/requests\[1\]\.id/);
    expect(() => parseBackup(file([], [{ ...learning(), outcome: 'unknown' }])))
      .toThrow(/learning\[0\]\.outcome/);
  });

  it('rejects oversized files', () => {
    expect(() => parseBackup(' '.repeat(MAX_BACKUP_BYTES + 1))).toThrow(BackupError);
  });
});

describe('merging backups', () => {
  it('adds new requests, updates older ones and keeps newer or equal local copies', () => {
    const local = [
      request({ id: 'older' }),
      request({ id: 'newer', updatedAt: '2026-12-25T00:00:00Z', userDescription: 'local' }),
      request({ id: 'tie', userDescription: 'local tie' }),
      request({ id: 'local-only' }),
    ];
    const incoming = [
      request({ id: 'older', updatedAt: '2026-12-24T00:00:00Z', userDescription: 'backup' }),
      request({ id: 'newer', updatedAt: '2026-12-24T00:00:00Z', userDescription: 'backup' }),
      // Same instant as the local copy, expressed in UTC.
      request({ id: 'tie', updatedAt: '2026-12-20T08:00:00Z', userDescription: 'backup tie' }),
      request({ id: 'new' }),
    ];

    const result = mergeRequests(local, incoming);
    expect(result).toMatchObject({ added: 1, updated: 1, skipped: 2 });
    expect(result.requests.map(r => r.id)).toEqual(['older', 'newer', 'tie', 'local-only', 'new']);
    expect(result.requests.map(r => r.userDescription).slice(0, 3)).toEqual(['backup', 'local', 'local tie']);
    expect(local[0].userDescription).toBe(request().userDescription);
  });

  it('keeps one latest learning outcome per request and deduplicates legacy entries', () => {
    const legacy = learning({ requestId: undefined });
    delete legacy.requestId;
    const initial = [
      learning({ outcome: 'needs_more_info', timestamp: '2026-12-21T00:00:00Z' }),
      legacy,
    ];
    const incoming = [
      learning(),
      { ...legacy },
    ];
    const first = mergeLearning(initial, incoming);
    expect(first.changed).toBe(1);
    expect(first.learning).toEqual([learning(), legacy]);
    expect(mergeLearning(first.learning, incoming)).toEqual({ learning: first.learning, changed: 0 });
    expect(mergeLearning(first.learning, [initial[0]]).learning).toEqual(first.learning);
  });

  it('previews without changing data and importing twice is idempotent', () => {
    const text = file([request()], [learning()]);
    expect(previewRestore(parseBackup(text))).toEqual({
      added: 1, updated: 0, skipped: 0, learningChanged: 1,
    });
    expect(useRequestStore.getState().requests).toEqual([]);
    expect(getLearningEntries()).toEqual([]);

    restoreBackup(text);
    expect(restoreBackup(text)).toEqual({
      added: 0, updated: 0, skipped: 1, learningChanged: 0,
    });
    expect(useRequestStore.getState().requests).toHaveLength(1);
    expect(getLearningEntries()).toHaveLength(1);
  });

  it('restores learning data even when its request was previously deleted', () => {
    expect(restoreBackup(file([], [learning()])).learningChanged).toBe(1);
    expect(useRequestStore.getState().requests).toEqual([]);
    expect(getCompanyStats('hot').totalRequests).toBe(1);
  });
});

describe('storage failures', () => {
  it.each(['il-consumer-agent-requests', LEARNING_STORAGE_KEY])(
    'rolls back when writing %s fails',
    (failingKey) => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const original = request({ id: 'original' });
      restoreBackup(file([original], [learning({ requestId: 'original', outcome: 'rejected' })]));
      const beforeRequests = localStorage.getItem('il-consumer-agent-requests');
      const beforeLearning = localStorage.getItem(LEARNING_STORAGE_KEY);

      const storageProto = Object.getPrototypeOf(localStorage) as Storage;
      const setItem = storageProto.setItem;
      let failed = false;
      vi.spyOn(storageProto, 'setItem').mockImplementation(function (this: Storage, key, value) {
        if (key === failingKey && !failed) {
          failed = true;
          throw new DOMException('Quota exceeded', 'QuotaExceededError');
        }
        return setItem.call(this, key, value);
      });

      expect(() => restoreBackup(file([request()], [learning()]))).toThrow(BackupError);
      expect(failed).toBe(true);
      expect(useRequestStore.getState().requests).toEqual([original]);
      expect(getLearningEntries()).toEqual([learning({ requestId: 'original', outcome: 'rejected' })]);
      expect(JSON.parse(localStorage.getItem('il-consumer-agent-requests')!).state.requests)
        .toEqual(JSON.parse(beforeRequests!).state.requests);
      expect(localStorage.getItem(LEARNING_STORAGE_KEY)).toBe(beforeLearning);
      expect(getCompanyStats('hot')).toMatchObject({ totalRequests: 1, successRate: 0 });
    },
  );
});
