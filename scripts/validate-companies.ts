/**
 * Validate every company file in src/data/companies.
 *
 *   npm run validate:data            # errors fail, warnings are listed
 *   npm run validate:data -- --strict  # warnings fail too
 *
 * Runs on plain Node (22.18+ strips TypeScript types natively), no build step.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatValidationReport, validateKnowledgeBase } from '../src/data/companies/validate.ts';

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src/data/companies');
const strict = process.argv.includes('--strict');

const files = readdirSync(dir).filter(f => f.endsWith('.json')).sort();
const entries: unknown[] = [];
let parseFailures = 0;

for (const file of files) {
  try {
    const data: unknown = JSON.parse(readFileSync(path.join(dir, file), 'utf8'));
    const id = typeof data === 'object' && data !== null ? (data as { id?: unknown }).id : undefined;
    if (id !== file.replace(/\.json$/, '')) {
      console.log(`ERROR ${file}: id ${JSON.stringify(id)} must match the file name`);
      parseFailures++;
    }
    entries.push(data);
  } catch (err) {
    console.log(`ERROR ${file}: invalid JSON (${(err as Error).message})`);
    parseFailures++;
  }
}

const result = validateKnowledgeBase(entries);
const report = formatValidationReport(result);
if (report) console.log(report);

const errors = parseFailures
  + result.companies.reduce((n, c) => n + c.errors.length, 0)
  + result.crossCompany.filter(i => i.severity === 'error').length;
const warnings = result.companies.reduce((n, c) => n + c.warnings.length, 0)
  + result.crossCompany.filter(i => i.severity === 'warning').length;

console.log(`\n${files.length} companies checked: ${errors} error(s), ${warnings} warning(s)`);
process.exit(errors > 0 || (strict && warnings > 0) ? 1 : 0);
