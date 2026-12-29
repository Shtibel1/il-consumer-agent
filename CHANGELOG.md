# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [0.4.0] - 2026-12-29

### Added
- **Local backup and restore** in the request tracker: download all requests
  (including drafts, replies, status history and SLA deadlines) and learned
  outcomes as a versioned JSON file, and restore them in the same or another
  browser. Everything stays on the user's device.
- Strict, all-or-nothing validation of imported backups, with the exact path of
  any invalid field, and a preview before restoring.
- Non-destructive, idempotent merge: new requests are added, the most recently
  updated version of an existing request wins, and learning keeps one outcome
  per request. If browser storage fails, the restore is rolled back.

## [0.3.0] - 2026-12-17

### Added
- **Escalation planner** (`src/services/escalation.ts`) that works on each
  company's real escalation ladder: current and next step, ladder-exhausted
  detection, channel ranking (verified first, then written channels such as
  email, web form and fax before chat and phone, so every escalation leaves a
  paper trail) and the expected reply date from the step's
  `typicalResponseDays`.
- The request detail view shows which ladder step is handling the case.

### Changed
- Escalation suggestions now name the actual next step and its best channel,
  e.g. "הסלמה לנציב פניות הציבור (רמה 2) דרך מייל: ombudsman@hot.net.il",
  and point to the regulator's complaint page once every step is used.
- A request in `escalated` status gets a "send the pending escalation"
  reminder instead of another "escalate" suggestion.
- `transitionRequest`, `isSlaBreach` and `getSuggestedEscalation` take an
  optional clock (`now`) for deterministic tests.

### Fixed
- Escalating no longer climbs past the top of the company's ladder (it used to
  produce levels with no matching step).
- The SLA deadline is reset per escalation step: escalating clears the old,
  already-breached deadline and sending the escalation starts a new one from
  that step's typical response time. Before, an escalated request stayed
  "overdue" forever and kept asking to be escalated again.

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

[0.4.0]: https://github.com/Shtibel1/il-consumer-agent/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/Shtibel1/il-consumer-agent/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/Shtibel1/il-consumer-agent/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/Shtibel1/il-consumer-agent/releases/tag/v0.1.0
