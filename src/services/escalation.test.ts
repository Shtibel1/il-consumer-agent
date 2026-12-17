import { describe, it, expect } from 'vitest';
import {
  canEscalate,
  clampEscalationLevel,
  getCurrentStep,
  getEscalationOutlook,
  getMaxEscalationLevel,
  getNextStep,
  rankChannels,
} from './escalation';
import { getSuggestedEscalation, isSlaBreach, transitionRequest } from './stateMachine';
import type { ContactChannel, Request } from '../types';

const NOW = new Date('2026-12-17T08:00:00Z');

function request(overrides: Partial<Request> = {}): Request {
  return {
    id: 'r1',
    companyId: 'hot',
    scenario: 'cancellation',
    userDescription: 'Cancel my subscription',
    draftContent: '',
    draftContentHe: '',
    status: 'awaiting_reply',
    currentEscalationLevel: 0,
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
    replies: [],
    statusHistory: [],
    tags: [],
    costEstimate: 0.5,
    ...overrides,
  };
}

function channel(type: ContactChannel['type'], verified = true): ContactChannel {
  return { type, value: type, sourceUrl: 'https://example.com', verified };
}

const daysAfter = (iso: string | undefined, from: Date) =>
  iso ? Math.round((new Date(iso).getTime() - from.getTime()) / 86_400_000) : NaN;

describe('escalation ladder', () => {
  it('maps level 0 to the first step and the max level to the last step', () => {
    expect(getMaxEscalationLevel('hot')).toBe(3);
    expect(getCurrentStep(request())?.name).toBe('Customer Service');
    expect(getCurrentStep(request({ currentEscalationLevel: 3 }))?.name).toBe('Ministry of Communications');
  });

  it('clamps out-of-range levels instead of returning undefined steps', () => {
    expect(clampEscalationLevel('hot', 9)).toBe(3);
    expect(clampEscalationLevel('hot', -2)).toBe(0);
    expect(clampEscalationLevel('hot', Number.NaN)).toBe(0);
    expect(getCurrentStep(request({ currentEscalationLevel: 7 }))?.level).toBe(4);
  });

  it('knows when the ladder is exhausted', () => {
    expect(getNextStep(request({ currentEscalationLevel: 2 }))?.name).toBe('Ministry of Communications');
    expect(canEscalate(request({ currentEscalationLevel: 2 }))).toBe(true);
    expect(getNextStep(request({ currentEscalationLevel: 3 }))).toBeNull();
    expect(canEscalate(request({ currentEscalationLevel: 3 }))).toBe(false);
  });

  it('handles unknown companies safely', () => {
    const r = request({ companyId: 'no-such-company' });
    expect(getCurrentStep(r)).toBeNull();
    expect(canEscalate(r)).toBe(false);
    expect(getEscalationOutlook(r, NOW)).toEqual({ kind: 'unknown_company' });
  });

  it('plans the next step with its expected reply date', () => {
    const outlook = getEscalationOutlook(request({ currentEscalationLevel: 1 }), NOW);
    expect(outlook.kind).toBe('next');
    if (outlook.kind !== 'next') return;
    expect(outlook.plan.step.name).toBe('Company Ombudsman');
    expect(outlook.plan.level).toBe(2);
    expect(outlook.plan.isFinalStep).toBe(false);
    expect(daysAfter(outlook.plan.expectedReplyBy.toISOString(), NOW)).toBe(14);
  });

  it('points to the regulator when every step is used', () => {
    const outlook = getEscalationOutlook(request({ currentEscalationLevel: 3 }), NOW);
    expect(outlook.kind).toBe('exhausted');
    if (outlook.kind !== 'exhausted') return;
    expect(outlook.regulator.complaintUrl).toMatch(/^https:\/\//);
  });
});

describe('rankChannels', () => {
  it('puts verified written channels first and keeps ties stable', () => {
    const ranked = rankChannels([
      channel('phone'),
      channel('email', false),
      channel('webform'),
      channel('email'),
      { ...channel('phone'), value: 'second phone' },
    ]);
    expect(ranked.map(c => [c.type, c.verified, c.value])).toEqual([
      ['email', true, 'email'],
      ['webform', true, 'webform'],
      ['phone', true, 'phone'],
      ['phone', true, 'second phone'],
      ['email', false, 'email'],
    ]);
  });
});

describe('state machine escalation flow', () => {
  it('never escalates past the top of the ladder', () => {
    const top = request({ status: 'replied', currentEscalationLevel: 3 });
    expect(transitionRequest(top, 'escalated', undefined, NOW).currentEscalationLevel).toBe(3);
  });

  it('clears the stale deadline on escalation and sets a new one when it is sent', () => {
    const breached = request({ slaDeadline: new Date(NOW.getTime() - 86_400_000).toISOString() });
    expect(isSlaBreach(breached, NOW)).toBe(true);

    const escalated = transitionRequest(breached, 'escalated', undefined, NOW);
    expect(escalated.currentEscalationLevel).toBe(1);
    expect(escalated.slaDeadline).toBeUndefined();
    expect(isSlaBreach(escalated, NOW)).toBe(false);

    const sent = transitionRequest(escalated, 'awaiting_reply', undefined, NOW);
    // HOT level 2 (Service Manager) typically answers within 3 days.
    expect(daysAfter(sent.slaDeadline, NOW)).toBe(3);
    expect(isSlaBreach(sent, NOW)).toBe(false);
  });

  it('names the real next step and its best channel in suggestions', () => {
    const breached = request({
      currentEscalationLevel: 1,
      slaDeadline: new Date(NOW.getTime() - 1000).toISOString(),
    });
    const s = getSuggestedEscalation(breached, NOW);
    expect(s?.suggestedAction).toBe('Escalate to Company Ombudsman (level 2) via email: ombudsman@hot.net.il');
    expect(s?.suggestedActionHe).toBe('הסלמה לנציב פניות הציבור (רמה 2) דרך מייל: ombudsman@hot.net.il');
  });

  it('suggests following up with the regulator once the ladder is exhausted', () => {
    const rejected = request({
      status: 'replied',
      currentEscalationLevel: 3,
      replies: [{ id: 'x', content: 'no', receivedAt: NOW.toISOString(), channel: 'email', outcome: 'rejected', responseTimeDays: 2 }],
    });
    const s = getSuggestedEscalation(rejected, NOW);
    expect(s?.suggestedAction).toContain('All escalation steps are used');
    expect(s?.suggestedActionHe).toContain('משרד התקשורת');
  });

  it('reminds to send a pending escalation instead of escalating again', () => {
    const pending = request({ status: 'escalated', currentEscalationLevel: 2 });
    const s = getSuggestedEscalation(pending, NOW);
    expect(s?.reason).toBe('Escalation decided but not sent yet');
    expect(s?.suggestedAction).toBe('Send the escalation to Company Ombudsman via email: ombudsman@hot.net.il');
  });

  it('does not suggest anything for drafts or healthy requests', () => {
    expect(getSuggestedEscalation(request({ status: 'draft' }), NOW)).toBeNull();
    expect(getSuggestedEscalation(request({ slaDeadline: new Date(NOW.getTime() + 86_400_000).toISOString() }), NOW)).toBeNull();
  });
});
