import type { Company, ContactChannel, EscalationStep, Request } from '../types';
import { getCompanyById } from '../data/companies';
import { addDays } from 'date-fns';

/**
 * Escalation planning over a company's escalation ladder.
 *
 * Level convention: `request.currentEscalationLevel` counts escalations made so
 * far. Level 0 is the original request, handled by the first ladder step
 * (usually customer service); level N is handled by `escalationLadder[N]`.
 * The highest reachable level is `escalationLadder.length - 1` (usually the
 * regulator).
 */

/** Written channels first: escalations should leave a paper trail. */
const CHANNEL_PREFERENCE: readonly ContactChannel['type'][] = [
  'email',
  'webform',
  'fax',
  'whatsapp',
  'app',
  'chat',
  'phone',
];

export interface EscalationPlan {
  /** Ladder step that should receive the escalation. */
  step: EscalationStep;
  /** Request level after the escalation is made. */
  level: number;
  /** Step channels ordered by verified first, then written before spoken. */
  channels: ContactChannel[];
  /** When a reply from this step is expected, based on `typicalResponseDays`. */
  expectedReplyBy: Date;
  /** True when this is the last step on the ladder. */
  isFinalStep: boolean;
}

export type EscalationOutlook =
  | { kind: 'next'; plan: EscalationPlan }
  | { kind: 'exhausted'; step: EscalationStep; regulator: Company['regulator'] }
  | { kind: 'unknown_company' };

function ladderOf(companyOrId: Company | string): EscalationStep[] | null {
  const company = typeof companyOrId === 'string' ? getCompanyById(companyOrId) : companyOrId;
  return company ? company.escalationLadder : null;
}

/** Highest level a request for this company can reach, or 0 if unknown. */
export function getMaxEscalationLevel(company: Company | string): number {
  const ladder = ladderOf(company);
  return ladder && ladder.length > 0 ? ladder.length - 1 : 0;
}

/** Clamps a level into the company's ladder range. */
export function clampEscalationLevel(company: Company | string, level: number): number {
  const max = getMaxEscalationLevel(company);
  if (!Number.isFinite(level) || level < 0) return 0;
  return Math.min(Math.floor(level), max);
}

/** The ladder step currently handling the request (null for unknown companies). */
export function getCurrentStep(request: Pick<Request, 'companyId' | 'currentEscalationLevel'>): EscalationStep | null {
  const ladder = ladderOf(request.companyId);
  if (!ladder || ladder.length === 0) return null;
  return ladder[clampEscalationLevel(request.companyId, request.currentEscalationLevel)];
}

/** The next ladder step, or null when the ladder is exhausted or unknown. */
export function getNextStep(request: Pick<Request, 'companyId' | 'currentEscalationLevel'>): EscalationStep | null {
  const ladder = ladderOf(request.companyId);
  if (!ladder) return null;
  const next = clampEscalationLevel(request.companyId, request.currentEscalationLevel) + 1;
  return next < ladder.length ? ladder[next] : null;
}

export function canEscalate(request: Pick<Request, 'companyId' | 'currentEscalationLevel'>): boolean {
  return getNextStep(request) !== null;
}

/** Orders channels: verified before unverified, then by CHANNEL_PREFERENCE. Stable. */
export function rankChannels(channels: readonly ContactChannel[]): ContactChannel[] {
  const rank = (c: ContactChannel) => {
    const i = CHANNEL_PREFERENCE.indexOf(c.type);
    return (c.verified ? 0 : 100) + (i === -1 ? CHANNEL_PREFERENCE.length : i);
  };
  return channels
    .map((channel, index) => ({ channel, index }))
    .sort((a, b) => rank(a.channel) - rank(b.channel) || a.index - b.index)
    .map(({ channel }) => channel);
}

/** Builds a plan for handing a request to a given step. */
export function planForStep(step: EscalationStep, ladderLength: number, now: Date = new Date()): EscalationPlan {
  return {
    step,
    level: step.level - 1,
    channels: rankChannels(step.channels),
    expectedReplyBy: addDays(now, step.typicalResponseDays),
    isFinalStep: step.level === ladderLength,
  };
}

/** What escalating this request would mean right now. */
export function getEscalationOutlook(
  request: Pick<Request, 'companyId' | 'currentEscalationLevel'>,
  now: Date = new Date(),
): EscalationOutlook {
  const company = getCompanyById(request.companyId);
  if (!company || company.escalationLadder.length === 0) return { kind: 'unknown_company' };
  const next = getNextStep(request);
  if (!next) {
    const step = company.escalationLadder[company.escalationLadder.length - 1];
    return { kind: 'exhausted', step, regulator: company.regulator };
  }
  return { kind: 'next', plan: planForStep(next, company.escalationLadder.length, now) };
}

/** Short "via email: x@y" style hint for the best channel of a plan, if any. */
export function describeBestChannel(plan: EscalationPlan): { en: string; he: string } | null {
  const best = plan.channels[0];
  if (!best) return null;
  return { en: ` via ${best.type}: ${best.value}`, he: ` דרך ${CHANNEL_NAMES_HE[best.type]}: ${best.value}` };
}

const CHANNEL_NAMES_HE: Record<ContactChannel['type'], string> = {
  email: 'מייל',
  webform: 'טופס מקוון',
  whatsapp: 'וואטסאפ',
  chat: "צ'אט",
  phone: 'טלפון',
  fax: 'פקס',
  app: 'אפליקציה',
};
