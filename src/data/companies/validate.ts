/**
 * Runtime validation for the company knowledge base.
 *
 * Company files are community-maintained JSON, so TypeScript's structural
 * typing can't protect us: a typo'd channel type, a missing `sourceUrl` or a
 * broken escalation ladder would silently ship. This module checks every
 * company against the schema *and* the project's data rules (every fact has
 * an https source, unverified facts explain why, ladders are sequential, SLAs
 * are coherent) and reports precise, path-addressed issues.
 *
 * - `errors` break the app or the data rules and fail CI.
 * - `warnings` are quality gaps worth fixing but not blocking.
 */
import type { Company, ContactChannel, ScenarioType } from '../../types/index.ts';

export type IssueSeverity = 'error' | 'warning';

export interface ValidationIssue {
  severity: IssueSeverity;
  /** Dotted path inside the company object, e.g. `contactChannels[2].sourceUrl`. */
  path: string;
  message: string;
}

export interface CompanyValidationResult {
  /** Company id when it could be read, otherwise `<unknown>`. */
  companyId: string;
  valid: boolean;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
}

export const INDUSTRIES: readonly Company['industry'][] = [
  'telecom', 'utilities', 'banking', 'insurance', 'internet', 'tv',
];

export const CHANNEL_TYPES: readonly ContactChannel['type'][] = [
  'email', 'webform', 'whatsapp', 'chat', 'phone', 'fax', 'app',
];

export const SCENARIO_TYPES: readonly ScenarioType[] = [
  'cancellation', 'wrong_charge', 'unresolved_fault', 'other',
];

/** Scenarios the app actively supports; a missing SLA falls back to scenario defaults. */
const CORE_SCENARIOS: readonly ScenarioType[] = ['cancellation', 'wrong_charge', 'unresolved_fault'];

const ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const HEBREW_PATTERN = /[\u0590-\u05FF]/;
const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i;
const WHATSAPP_PATTERN = /^https:\/\/wa\.me\/\d{8,15}$/;
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Israeli phone/fax formats we accept:
 * - star codes: `*123`, `*2000`
 * - toll-free / premium / national: `1-800-...`, `1700-...`, `1-599-...`
 * - landline & mobile: `03-1234567`, `052-9990123`, `077-1234567`
 * - short service numbers: `166`, `103`
 * Hyphens and spaces are optional; an international `+972` prefix is allowed.
 */
export function isIsraeliPhoneNumber(value: string): boolean {
  const compact = value.replace(/[\s-]/g, '');
  if (/^\*\d{2,5}$/.test(compact)) return true;
  if (/^1(?:700|800|801|599)\d{6}$/.test(compact)) return true;
  if (/^\d{3,4}$/.test(compact)) return true;
  const national = compact.startsWith('+972') ? `0${compact.slice(4)}` : compact;
  return /^0(?:[2-489]\d{7}|5\d{8}|7\d{8})$/.test(national);
}

export function isHttpsUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname.includes('.');
  } catch {
    return false;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

class IssueCollector {
  readonly issues: ValidationIssue[] = [];

  error(path: string, message: string) {
    this.issues.push({ severity: 'error', path, message });
  }

  warn(path: string, message: string) {
    this.issues.push({ severity: 'warning', path, message });
  }

  requireString(obj: Record<string, unknown>, key: string, path: string) {
    if (!isNonEmptyString(obj[key])) this.error(join(path, key), 'must be a non-empty string');
  }

  requireHebrew(obj: Record<string, unknown>, key: string, path: string) {
    const value = obj[key];
    if (!isNonEmptyString(value)) {
      this.error(join(path, key), 'must be a non-empty string');
    } else if (!HEBREW_PATTERN.test(value)) {
      this.error(join(path, key), 'must contain Hebrew text');
    }
  }

  requireHttps(obj: Record<string, unknown>, key: string, path: string) {
    if (!isHttpsUrl(obj[key])) this.error(join(path, key), 'must be an https:// URL');
  }

  requireBoolean(obj: Record<string, unknown>, key: string, path: string) {
    if (typeof obj[key] !== 'boolean') this.error(join(path, key), 'must be true or false');
  }
}

function join(path: string, key: string | number): string {
  if (typeof key === 'number') return `${path}[${key}]`;
  return path ? `${path}.${key}` : key;
}

function validateChannel(c: IssueCollector, channel: unknown, path: string) {
  if (!isRecord(channel)) {
    c.error(path, 'must be an object');
    return;
  }

  const type = channel.type;
  if (!CHANNEL_TYPES.includes(type as ContactChannel['type'])) {
    c.error(join(path, 'type'), `must be one of ${CHANNEL_TYPES.join(', ')} (got ${JSON.stringify(type)})`);
  }

  const value = channel.value;
  if (!isNonEmptyString(value)) {
    c.error(join(path, 'value'), 'must be a non-empty string');
  } else {
    switch (type) {
      case 'email':
        if (!EMAIL_PATTERN.test(value)) c.error(join(path, 'value'), `"${value}" is not a valid email address`);
        break;
      case 'phone':
      case 'fax':
        if (!isIsraeliPhoneNumber(value)) c.error(join(path, 'value'), `"${value}" is not a recognised Israeli ${type} number`);
        break;
      case 'whatsapp':
        if (!WHATSAPP_PATTERN.test(value)) c.error(join(path, 'value'), `"${value}" must be a https://wa.me/<international number> link`);
        break;
      case 'webform':
        if (!isHttpsUrl(value)) c.error(join(path, 'value'), `"${value}" must be an https:// URL`);
        break;
      default:
        break; // chat/app values are free-text names or URLs
    }
  }

  c.requireHttps(channel, 'sourceUrl', path);
  c.requireBoolean(channel, 'verified', path);

  if (channel.verified === false && !isNonEmptyString(channel.notes)) {
    c.warn(join(path, 'notes'), 'unverified channel should explain what needs verifying');
  }
}

function validateEscalationLadder(c: IssueCollector, ladder: unknown) {
  if (!Array.isArray(ladder) || ladder.length === 0) {
    c.error('escalationLadder', 'must be a non-empty array');
    return;
  }

  let previousDays = -1;
  ladder.forEach((step, i) => {
    const path = join('escalationLadder', i);
    if (!isRecord(step)) {
      c.error(path, 'must be an object');
      return;
    }

    if (step.level !== i + 1) {
      c.error(join(path, 'level'), `levels must be sequential starting at 1 (expected ${i + 1}, got ${JSON.stringify(step.level)})`);
    }
    c.requireString(step, 'name', path);
    c.requireHebrew(step, 'nameHe', path);
    c.requireString(step, 'description', path);
    c.requireHebrew(step, 'descriptionHe', path);
    c.requireHttps(step, 'sourceUrl', path);
    c.requireBoolean(step, 'verified', path);

    if (!isNonNegativeInteger(step.typicalResponseDays)) {
      c.error(join(path, 'typicalResponseDays'), 'must be a non-negative integer');
    } else {
      if (step.typicalResponseDays < previousDays) {
        c.warn(join(path, 'typicalResponseDays'), 'is shorter than the previous level; higher levels usually take longer');
      }
      previousDays = step.typicalResponseDays;
    }

    if (!Array.isArray(step.channels) || step.channels.length === 0) {
      c.error(join(path, 'channels'), 'every escalation level needs at least one channel');
    } else {
      step.channels.forEach((ch, j) => validateChannel(c, ch, join(join(path, 'channels'), j)));
    }
  });
}

function validateSla(c: IssueCollector, slaInfo: unknown) {
  if (!Array.isArray(slaInfo)) {
    c.error('slaInfo', 'must be an array');
    return;
  }

  const seen = new Set<string>();
  slaInfo.forEach((sla, i) => {
    const path = join('slaInfo', i);
    if (!isRecord(sla)) {
      c.error(path, 'must be an object');
      return;
    }

    const scenario = sla.scenario;
    if (!SCENARIO_TYPES.includes(scenario as ScenarioType)) {
      c.error(join(path, 'scenario'), `must be one of ${SCENARIO_TYPES.join(', ')} (got ${JSON.stringify(scenario)})`);
    } else if (seen.has(scenario as string)) {
      c.error(join(path, 'scenario'), `duplicate SLA for "${scenario}"`);
    } else {
      seen.add(scenario as string);
    }

    const response = sla.maxResponseDays;
    const resolution = sla.maxResolutionDays;
    const responseOk = isNonNegativeInteger(response) && response > 0;
    const resolutionOk = isNonNegativeInteger(resolution) && resolution > 0;
    if (!responseOk) c.error(join(path, 'maxResponseDays'), 'must be a positive integer');
    if (!resolutionOk) c.error(join(path, 'maxResolutionDays'), 'must be a positive integer');
    if (responseOk && resolutionOk && resolution < response) {
      c.error(join(path, 'maxResolutionDays'), 'cannot be shorter than maxResponseDays');
    }

    c.requireHttps(sla, 'sourceUrl', path);
    c.requireBoolean(sla, 'verified', path);
  });

  for (const scenario of CORE_SCENARIOS) {
    if (!seen.has(scenario)) {
      c.warn('slaInfo', `no SLA for "${scenario}"; the generic scenario default will be used`);
    }
  }
}

function validateConsumerRights(c: IssueCollector, rights: unknown) {
  if (!Array.isArray(rights)) {
    c.error('consumerRights', 'must be an array');
    return;
  }

  rights.forEach((right, i) => {
    const path = join('consumerRights', i);
    if (!isRecord(right)) {
      c.error(path, 'must be an object');
      return;
    }
    c.requireString(right, 'id', path);
    c.requireString(right, 'name', path);
    c.requireHebrew(right, 'nameHe', path);
    c.requireString(right, 'description', path);
    c.requireHebrew(right, 'descriptionHe', path);
    c.requireString(right, 'lawReference', path);
    c.requireHebrew(right, 'lawReferenceHe', path);
    c.requireHttps(right, 'sourceUrl', path);
    c.requireBoolean(right, 'verified', path);
    const scenarios = right.applicableScenarios;
    if (!Array.isArray(scenarios) || scenarios.length === 0) {
      c.error(join(path, 'applicableScenarios'), 'must list at least one scenario');
    } else {
      scenarios.forEach((s, j) => {
        if (!SCENARIO_TYPES.includes(s as ScenarioType)) {
          c.error(join(join(path, 'applicableScenarios'), j), `unknown scenario ${JSON.stringify(s)}`);
        }
      });
    }
  });
}

function validateRate(c: IssueCollector, value: unknown, path: string) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) {
    c.error(path, 'must be a fraction between 0 and 1');
  }
}

function validateStats(c: IssueCollector, stats: unknown) {
  if (!isRecord(stats)) {
    c.error('stats', 'must be an object');
    return;
  }
  if (!isNonNegativeInteger(stats.totalRequests)) c.error('stats.totalRequests', 'must be a non-negative integer');
  if (typeof stats.avgResponseDays !== 'number' || !(stats.avgResponseDays >= 0)) {
    c.error('stats.avgResponseDays', 'must be a non-negative number');
  }
  validateRate(c, stats.successRate, 'stats.successRate');
  validateRate(c, stats.escalationRate, 'stats.escalationRate');
  if (!isRecord(stats.byScenario)) {
    c.error('stats.byScenario', 'must be an object');
  } else {
    for (const key of Object.keys(stats.byScenario)) {
      if (!SCENARIO_TYPES.includes(key as ScenarioType)) {
        c.error(join('stats.byScenario', key), 'unknown scenario');
      }
    }
  }
}

function validateKeywords(c: IssueCollector, obj: Record<string, unknown>, key: 'keywords' | 'keywordsHe') {
  const list = obj[key];
  if (!Array.isArray(list) || list.length === 0) {
    c.error(key, 'must be a non-empty array of strings');
    return;
  }
  const seen = new Set<string>();
  list.forEach((kw, i) => {
    if (!isNonEmptyString(kw)) {
      c.error(join(key, i), 'must be a non-empty string');
      return;
    }
    if (key === 'keywordsHe' && !HEBREW_PATTERN.test(kw)) {
      c.error(join(key, i), `"${kw}" must contain Hebrew text`);
    }
    const normalized = kw.trim().toLowerCase();
    if (seen.has(normalized)) c.warn(join(key, i), `duplicate keyword "${kw}"`);
    seen.add(normalized);
  });
}

function validateLastUpdated(c: IssueCollector, value: unknown, now: Date) {
  if (typeof value !== 'string' || !ISO_DATE_PATTERN.test(value)) {
    c.error('lastUpdated', 'must be a YYYY-MM-DD date');
    return;
  }
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    c.error('lastUpdated', `"${value}" is not a real calendar date`);
  } else if (date.getTime() > now.getTime() + 24 * 60 * 60 * 1000) {
    c.error('lastUpdated', `"${value}" is in the future`);
  }
}

export interface ValidateOptions {
  /** Reference time for the "not in the future" check (defaults to now). */
  now?: Date;
}

/** Validate one company entry (as parsed from JSON). */
export function validateCompany(data: unknown, options: ValidateOptions = {}): CompanyValidationResult {
  const c = new IssueCollector();
  const now = options.now ?? new Date();

  if (!isRecord(data)) {
    c.error('', 'company entry must be a JSON object');
    return summarize('<unknown>', c.issues);
  }

  const companyId = isNonEmptyString(data.id) ? data.id : '<unknown>';
  if (!isNonEmptyString(data.id)) {
    c.error('id', 'must be a non-empty string');
  } else if (!ID_PATTERN.test(data.id)) {
    c.error('id', `"${data.id}" must be lowercase kebab-case (a-z, 0-9, -)`);
  }

  c.requireString(data, 'name', '');
  c.requireHebrew(data, 'nameHe', '');
  if (!INDUSTRIES.includes(data.industry as Company['industry'])) {
    c.error('industry', `must be one of ${INDUSTRIES.join(', ')} (got ${JSON.stringify(data.industry)})`);
  }
  c.requireHttps(data, 'website', '');

  if (!Array.isArray(data.contactChannels) || data.contactChannels.length === 0) {
    c.error('contactChannels', 'must be a non-empty array');
  } else {
    data.contactChannels.forEach((ch, i) => validateChannel(c, ch, join('contactChannels', i)));
  }

  validateEscalationLadder(c, data.escalationLadder);
  validateSla(c, data.slaInfo);
  validateConsumerRights(c, data.consumerRights);

  if (!isRecord(data.regulator)) {
    c.error('regulator', 'must be an object');
  } else {
    c.requireString(data.regulator, 'name', 'regulator');
    c.requireHebrew(data.regulator, 'nameHe', 'regulator');
    c.requireHttps(data.regulator, 'website', 'regulator');
    c.requireHttps(data.regulator, 'complaintUrl', 'regulator');
  }

  validateKeywords(c, data, 'keywords');
  validateKeywords(c, data, 'keywordsHe');
  validateStats(c, data.stats);
  validateLastUpdated(c, data.lastUpdated, now);

  return summarize(companyId, c.issues);
}

function summarize(companyId: string, issues: ValidationIssue[]): CompanyValidationResult {
  const errors = issues.filter(i => i.severity === 'error');
  const warnings = issues.filter(i => i.severity === 'warning');
  return { companyId, valid: errors.length === 0, errors, warnings };
}

export interface KnowledgeBaseValidationResult {
  valid: boolean;
  companies: CompanyValidationResult[];
  /** Cross-company problems (duplicate ids, keywords that are another company's brand). */
  crossCompany: ValidationIssue[];
}

/**
 * Validate the whole knowledge base: every company individually plus
 * cross-company rules. Duplicate ids are errors. Generic category keywords
 * ("bank", "סלולרי") may be shared on purpose, but a keyword that is another
 * company's *brand name* is a warning: it pulls that brand's complaints
 * towards the wrong company in the classifier.
 */
export function validateKnowledgeBase(entries: readonly unknown[], options: ValidateOptions = {}): KnowledgeBaseValidationResult {
  const results = entries.map(e => validateCompany(e, options));
  const crossCompany: ValidationIssue[] = [];

  const idIndex = new Map<string, number>();
  const brandOwners = new Map<string, string>();

  entries.forEach((entry, i) => {
    if (!isRecord(entry) || !isNonEmptyString(entry.id)) return;
    const firstIndex = idIndex.get(entry.id);
    if (firstIndex !== undefined) {
      crossCompany.push({ severity: 'error', path: `[${i}].id`, message: `duplicate company id "${entry.id}" (also at index ${firstIndex})` });
      return;
    }
    idIndex.set(entry.id, i);
    for (const brand of [entry.name, entry.nameHe]) {
      if (isNonEmptyString(brand)) brandOwners.set(brand.trim().toLowerCase(), entry.id);
    }
  });

  entries.forEach((entry, i) => {
    if (!isRecord(entry) || !isNonEmptyString(entry.id)) return;
    for (const key of ['keywords', 'keywordsHe'] as const) {
      const list = entry[key];
      if (!Array.isArray(list)) continue;
      list.forEach((kw, j) => {
        if (!isNonEmptyString(kw)) return;
        const owner = brandOwners.get(kw.trim().toLowerCase());
        if (owner && owner !== entry.id) {
          crossCompany.push({
            severity: 'warning',
            path: `[${i}].${key}[${j}]`,
            message: `${entry.id} uses "${kw}", the brand name of ${owner}; this can misroute ${owner} complaints`,
          });
        }
      });
    }
  });

  const valid = results.every(r => r.valid) && crossCompany.every(i => i.severity !== 'error');
  return { valid, companies: results, crossCompany };
}

/** Human-readable multi-line report, e.g. for test failures or a CLI. */
export function formatValidationReport(result: KnowledgeBaseValidationResult): string {
  const lines: string[] = [];
  for (const company of result.companies) {
    for (const issue of [...company.errors, ...company.warnings]) {
      lines.push(`${issue.severity.toUpperCase()} ${company.companyId}${issue.path ? `.${issue.path}` : ''}: ${issue.message}`);
    }
  }
  for (const issue of result.crossCompany) {
    lines.push(`${issue.severity.toUpperCase()} ${issue.path}: ${issue.message}`);
  }
  return lines.join('\n');
}

/**
 * Validate a raw JSON entry and return it typed as `Company`, or throw with
 * every error listed. Used when registering companies so a broken file fails
 * fast (in tests, build and dev) instead of rendering half-broken data.
 */
export function defineCompany(data: unknown, options: ValidateOptions = {}): Company {
  const result = validateCompany(data, options);
  if (!result.valid) {
    const details = result.errors.map(e => `  - ${e.path || '(root)'}: ${e.message}`).join('\n');
    throw new Error(`Invalid company data for "${result.companyId}":\n${details}`);
  }
  return data as Company;
}
