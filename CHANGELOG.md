# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [0.2.0] - 2026-11-21

### Added
- **Company knowledge-base validator** (`src/data/companies/validate.ts`):
  checks every company against the schema and the project's sourcing rules and
  reports path-addressed errors (e.g. `cellcom.contactChannels[2].sourceUrl`)
  and warnings.
  - Errors: missing/non-https `sourceUrl`, unknown industry/channel/scenario
    values, malformed Israeli phone/fax numbers, emails, WhatsApp links and web
    forms, non-sequential escalation ladders or levels without channels,
    duplicate or incoherent SLAs (resolution shorter than response), missing
    Hebrew in `*He` fields, stats rates outside 0..1, invalid or future
    `lastUpdated`, non-kebab-case or duplicate ids.
  - Warnings: unverified data without `notes`, missing SLAs for core
    scenarios, escalation levels faster than the previous level, and keywords
    that are another company's brand name.
- `npm run validate:data` CLI (plain Node, `--strict` turns warnings into
  failures), now a CI step.
- Tests that every JSON file in `src/data/companies` is registered with an id
  matching its file name, and that each company is classified correctly by its
  own Hebrew and English name.

### Changed
- Companies are registered through `defineCompany()`, which validates at load
  time and throws with every error listed, replacing unchecked
  `as unknown as Company` casts. `rawCompanyData` is exported for tooling.

## [0.1.0] - 2026-11-11

### Added
- Hebrew RTL prototype: rule-based classifier, draft generator with legal
  citations, request lifecycle state machine, daily digest and 11 Israeli
  companies.
- Persistent, de-duplicated learning loop (`localStorage`, one vote per case,
  validated on load).
