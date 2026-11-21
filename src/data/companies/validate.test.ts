import { describe, expect, it } from 'vitest';
import { classifyCompany } from '../../services/classifier';
import { companies, rawCompanyData } from './index';
import {
  defineCompany,
  formatValidationReport,
  isHttpsUrl,
  isIsraeliPhoneNumber,
  validateCompany,
  validateKnowledgeBase,
} from './validate';

/** Every JSON file in this directory, keyed by path (e.g. `./cellcom.json`). */
const jsonFiles = import.meta.glob<{ id: string }>('./*.json', { eager: true, import: 'default' });
const NOW = new Date('2026-11-21T12:00:00Z');

function validCompany(): Record<string, unknown> {
  return {
    id: 'acme-telecom',
    name: 'Acme Telecom',
    nameHe: 'אקמי תקשורת',
    industry: 'telecom',
    website: 'https://www.acme.co.il',
    contactChannels: [
      { type: 'phone', value: '*1234', sourceUrl: 'https://www.acme.co.il/contact', verified: true },
      { type: 'email', value: 'service@acme.co.il', sourceUrl: 'https://www.acme.co.il/contact', verified: true },
      { type: 'fax', value: '03-1234567', sourceUrl: 'https://www.acme.co.il/contact', verified: false, notes: 'To verify' },
    ],
    escalationLadder: [
      {
        level: 1, name: 'Customer Service', nameHe: 'שירות לקוחות',
        description: 'First line', descriptionHe: 'קו ראשון',
        channels: [{ type: 'phone', value: '*1234', sourceUrl: 'https://www.acme.co.il/contact', verified: true }],
        typicalResponseDays: 1, sourceUrl: 'https://www.acme.co.il/contact', verified: true,
      },
      {
        level: 2, name: 'Regulator', nameHe: 'רגולטור',
        description: 'Regulator', descriptionHe: 'רגולטור',
        channels: [{ type: 'webform', value: 'https://www.gov.il/complaint', sourceUrl: 'https://www.gov.il', verified: true }],
        typicalResponseDays: 30, sourceUrl: 'https://www.gov.il', verified: true,
      },
    ],
    slaInfo: [
      { scenario: 'cancellation', maxResponseDays: 3, maxResolutionDays: 6, sourceUrl: 'https://www.kolzchut.org.il', verified: true },
      { scenario: 'wrong_charge', maxResponseDays: 5, maxResolutionDays: 30, sourceUrl: 'https://www.gov.il', verified: false },
      { scenario: 'unresolved_fault', maxResponseDays: 2, maxResolutionDays: 7, sourceUrl: 'https://www.gov.il', verified: false },
    ],
    consumerRights: [],
    regulator: {
      name: 'Ministry of Communications', nameHe: 'משרד התקשורת',
      website: 'https://www.gov.il/he/departments/ministry_of_communication',
      complaintUrl: 'https://www.gov.il/he/service/communication-service-complaint',
    },
    keywords: ['acme'],
    keywordsHe: ['אקמי'],
    stats: { totalRequests: 0, avgResponseDays: 0, successRate: 0, escalationRate: 0, byScenario: {} },
    lastUpdated: '2026-11-01',
  };
}

function errorPaths(data: unknown): string[] {
  return validateCompany(data, { now: NOW }).errors.map(e => e.path);
}

describe('company knowledge base', () => {
  it('every bundled company passes validation with no errors', () => {
    const result = validateKnowledgeBase(rawCompanyData);
    expect(formatValidationReport({ ...result, companies: result.companies.map(c => ({ ...c, warnings: [] })), crossCompany: result.crossCompany.filter(i => i.severity === 'error') })).toBe('');
    expect(result.valid).toBe(true);
  });

  it('registers every JSON file in src/data/companies exactly once, with id matching the file name', () => {
    const files = Object.keys(jsonFiles).map(p => p.replace('./', '')).sort();
    const registered = companies.map(c => `${c.id}.json`).sort();
    expect(registered).toEqual(files);

    for (const [file, data] of Object.entries(jsonFiles)) {
      expect(data.id, file).toBe(file.replace(/^\.\/|\.json$/g, ''));
    }
  });

  it('classifies each company by its own Hebrew and English name', () => {
    for (const company of companies) {
      expect(classifyCompany(company.nameHe)?.id, company.nameHe).toBe(company.id);
      expect(classifyCompany(company.name)?.id, company.name).toBe(company.id);
    }
  });
});

describe('validateCompany', () => {
  it('accepts a well-formed company', () => {
    const result = validateCompany(validCompany(), { now: NOW });
    expect(result.errors).toEqual([]);
    expect(result.valid).toBe(true);
    expect(result.companyId).toBe('acme-telecom');
  });

  it('rejects non-objects', () => {
    expect(validateCompany(null).valid).toBe(false);
    expect(validateCompany([]).companyId).toBe('<unknown>');
  });

  it('requires an https sourceUrl on every channel, including escalation channels', () => {
    const data = validCompany();
    (data.contactChannels as Record<string, unknown>[])[0].sourceUrl = 'http://acme.co.il';
    const ladder = data.escalationLadder as { channels: Record<string, unknown>[] }[];
    delete ladder[1].channels[0].sourceUrl;
    expect(errorPaths(data)).toEqual([
      'contactChannels[0].sourceUrl',
      'escalationLadder[1].channels[0].sourceUrl',
    ]);
  });

  it('flags unknown enum values for industry, channel type and SLA scenario', () => {
    const data = validCompany();
    data.industry = 'retail';
    (data.contactChannels as Record<string, unknown>[])[0].type = 'telegram';
    (data.slaInfo as Record<string, unknown>[])[0].scenario = 'refund';
    expect(errorPaths(data)).toEqual(
      expect.arrayContaining(['industry', 'contactChannels[0].type', 'slaInfo[0].scenario']),
    );
  });

  it('validates channel values by type', () => {
    const data = validCompany();
    data.contactChannels = [
      { type: 'email', value: 'not-an-email', sourceUrl: 'https://a.co.il', verified: true },
      { type: 'phone', value: '12345678901', sourceUrl: 'https://a.co.il', verified: true },
      { type: 'whatsapp', value: 'https://wa.me/abc', sourceUrl: 'https://a.co.il', verified: true },
      { type: 'webform', value: 'www.acme.co.il/form', sourceUrl: 'https://a.co.il', verified: true },
      { type: 'app', value: 'Acme App', sourceUrl: 'https://a.co.il', verified: true },
    ];
    expect(errorPaths(data)).toEqual([
      'contactChannels[0].value',
      'contactChannels[1].value',
      'contactChannels[2].value',
      'contactChannels[3].value',
    ]);
  });

  it('warns (not errors) when an unverified channel has no notes', () => {
    const data = validCompany();
    delete (data.contactChannels as Record<string, unknown>[])[2].notes;
    const result = validateCompany(data, { now: NOW });
    expect(result.valid).toBe(true);
    expect(result.warnings.map(w => w.path)).toEqual(['contactChannels[2].notes']);
  });

  it('requires sequential escalation levels with at least one channel each', () => {
    const data = validCompany();
    const ladder = data.escalationLadder as Record<string, unknown>[];
    ladder[1].level = 3;
    ladder[0].channels = [];
    expect(errorPaths(data)).toEqual(['escalationLadder[0].channels', 'escalationLadder[1].level']);
  });

  it('warns when a higher escalation level is faster than the previous one', () => {
    const data = validCompany();
    (data.escalationLadder as Record<string, unknown>[])[1].typicalResponseDays = 0;
    const result = validateCompany(data, { now: NOW });
    expect(result.valid).toBe(true);
    expect(result.warnings.map(w => w.path)).toEqual(['escalationLadder[1].typicalResponseDays']);
  });

  it('rejects incoherent and duplicate SLAs, and warns about missing core scenarios', () => {
    const data = validCompany();
    data.slaInfo = [
      { scenario: 'cancellation', maxResponseDays: 10, maxResolutionDays: 3, sourceUrl: 'https://a.co.il', verified: true },
      { scenario: 'cancellation', maxResponseDays: 0, maxResolutionDays: 1.5, sourceUrl: 'https://a.co.il', verified: true },
    ];
    const result = validateCompany(data, { now: NOW });
    expect(result.errors.map(e => e.path)).toEqual([
      'slaInfo[0].maxResolutionDays',
      'slaInfo[1].scenario',
      'slaInfo[1].maxResponseDays',
      'slaInfo[1].maxResolutionDays',
    ]);
    expect(result.warnings.map(w => w.message)).toEqual([
      'no SLA for "wrong_charge"; the generic scenario default will be used',
      'no SLA for "unresolved_fault"; the generic scenario default will be used',
    ]);
  });

  it('requires Hebrew text in *He fields and Hebrew keywords', () => {
    const data = validCompany();
    data.nameHe = 'Acme';
    data.keywordsHe = ['acme'];
    expect(errorPaths(data)).toEqual(['nameHe', 'keywordsHe[0]']);
  });

  it('validates consumer rights entries', () => {
    const data = validCompany();
    data.consumerRights = [{
      id: 'cancel-by-fax', name: 'Cancel by fax', nameHe: 'ביטול בפקס',
      description: 'd', descriptionHe: 'תיאור',
      lawReference: 'Consumer Protection Law s.13D', lawReferenceHe: 'חוק הגנת הצרכן סעיף 13ד',
      sourceUrl: 'https://www.kolzchut.org.il', verified: true,
      applicableScenarios: ['cancellation', 'refund'],
    }];
    expect(errorPaths(data)).toEqual(['consumerRights[0].applicableScenarios[1]']);
  });

  it('keeps stats rates within 0..1', () => {
    const data = validCompany();
    data.stats = { totalRequests: -1, avgResponseDays: 0, successRate: 85, escalationRate: 0.2, byScenario: { refunds: {} } };
    expect(errorPaths(data)).toEqual(['stats.totalRequests', 'stats.successRate', 'stats.byScenario.refunds']);
  });

  it('rejects malformed, impossible and future lastUpdated dates', () => {
    for (const value of ['15/01/2024', '2024-02-30', '2027-01-01']) {
      const data = validCompany();
      data.lastUpdated = value;
      expect(errorPaths(data), value).toEqual(['lastUpdated']);
    }
  });

  it('requires a kebab-case id', () => {
    const data = validCompany();
    data.id = 'Acme_Telecom';
    expect(errorPaths(data)).toEqual(['id']);
  });
});

describe('validateKnowledgeBase', () => {
  it('reports duplicate ids as errors', () => {
    const result = validateKnowledgeBase([validCompany(), validCompany()], { now: NOW });
    expect(result.valid).toBe(false);
    expect(result.crossCompany).toEqual([
      { severity: 'error', path: '[1].id', message: 'duplicate company id "acme-telecom" (also at index 0)' },
    ]);
  });

  it("warns when a keyword is another company's brand name, but allows shared category keywords", () => {
    const acme = { ...validCompany(), keywords: ['acme', 'cellular'] };
    const other = { ...validCompany(), id: 'other-co', name: 'Other', nameHe: 'אחרת', keywords: ['cellular', 'Acme Telecom'], keywordsHe: ['אחרת', 'אקמי תקשורת'] };
    const result = validateKnowledgeBase([acme, other], { now: NOW });
    expect(result.valid).toBe(true);
    expect(result.crossCompany.map(i => i.path)).toEqual(['[1].keywords[1]', '[1].keywordsHe[1]']);
    expect(result.crossCompany[0].message).toBe('other-co uses "Acme Telecom", the brand name of acme-telecom; this can misroute acme-telecom complaints');
  });

  it('formats a readable report', () => {
    const data = validCompany();
    data.website = 'acme.co.il';
    const report = formatValidationReport(validateKnowledgeBase([data], { now: NOW }));
    expect(report).toBe('ERROR acme-telecom.website: must be an https:// URL');
  });
});

describe('defineCompany', () => {
  it('returns valid data typed as Company', () => {
    expect(defineCompany(validCompany(), { now: NOW }).id).toBe('acme-telecom');
  });

  it('throws listing every error', () => {
    const data = validCompany();
    data.website = 'ftp://acme';
    data.industry = 'retail';
    expect(() => defineCompany(data, { now: NOW })).toThrow(
      /Invalid company data for "acme-telecom":\n {2}- industry: .*\n {2}- website: must be an https:\/\/ URL/,
    );
  });
});

describe('helpers', () => {
  it.each([
    '*123', '*2000', '052-9990123', '03-1234567', '077-1234567', '1-800-800-800', '1700-700-700', '166', '+972-52-999-0123',
  ])('accepts Israeli number %s', value => {
    expect(isIsraeliPhoneNumber(value)).toBe(true);
  });

  it.each(['12345678901', '052-999', 'abc', '*1', '+1-212-555-0100'])('rejects %s', value => {
    expect(isIsraeliPhoneNumber(value)).toBe(false);
  });

  it('isHttpsUrl only accepts absolute https URLs', () => {
    expect(isHttpsUrl('https://www.gov.il/he')).toBe(true);
    expect(isHttpsUrl('https://localhost')).toBe(false);
    expect(isHttpsUrl('http://www.gov.il')).toBe(false);
    expect(isHttpsUrl('/relative')).toBe(false);
    expect(isHttpsUrl(42)).toBe(false);
  });
});
