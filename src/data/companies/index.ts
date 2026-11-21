import type { Company } from '../../types';
import { defineCompany } from './validate';

import cellcomData from './cellcom.json';
import partnerData from './partner.json';
import hotData from './hot.json';
import yesData from './yes.json';
import bezeqData from './bezeq.json';
import pelephoneData from './pelephone.json';
import iecData from './iec.json';
import hapoalimData from './hapoalim.json';
import leumiData from './leumi.json';
import harelData from './harel.json';
import migdalData from './migdal.json';

/**
 * Raw JSON entries in display order. Add new company files here; every entry
 * is validated by `defineCompany` (and the knowledge-base test suite).
 */
export const rawCompanyData: readonly unknown[] = [
  cellcomData,
  partnerData,
  hotData,
  yesData,
  bezeqData,
  pelephoneData,
  iecData,
  hapoalimData,
  leumiData,
  harelData,
  migdalData,
];

export const companies: Company[] = rawCompanyData.map(data => defineCompany(data));

export function getCompanyById(id: string): Company | undefined {
  return companies.find(c => c.id === id);
}

export function getCompaniesByIndustry(industry: Company['industry']): Company[] {
  return companies.filter(c => c.industry === industry);
}

export function searchCompanies(query: string): Company[] {
  const lowerQuery = query.toLowerCase();
  return companies.filter(c => 
    c.name.toLowerCase().includes(lowerQuery) ||
    c.nameHe.includes(query) ||
    c.keywords.some(k => k.toLowerCase().includes(lowerQuery)) ||
    c.keywordsHe.some(k => k.includes(query))
  );
}

export function getAllCompanyIds(): string[] {
  return companies.map(c => c.id);
}
