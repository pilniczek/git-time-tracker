# HTML report Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `--format html` report: one table per work day with ticks and copy buttons, per-ticket time estimates under each table.

**Architecture:** Time model moves from skill script into `src/worktime.ts` (type-only imports, so Node runs it directly from the `.mts` skill script without build). HTML formatter reads `buildDocument` rows plus `estimateDays` output. Page is self-contained and saves ticks into itself.

**Tech Stack:** TypeScript, Jest (ts-jest), node:test for skill script.

**Spec:** `docs/superpowers/specs/2026-11-27-html-report-design.md`

## Global Constraints

- No external assets in HTML; commit text via `textContent`; embedded JSON escapes `<`.
- Estimates in quarter hours, shown as `<n> h` (e.g. `2.25 h`).
- Skill `sessions` text output unchanged; `npm test` (jest + `test:worklog`) and `npm run typecheck` green.
- No code comments (repo owner rule).

## Review Focus

- Commit message with `<`, `&`, quotes: escaped in table and copy payload. Test in Task 3.
- Config without `worklog` section: tables render, no estimate lists, no crash. Test in Task 3.
- Day whose events are all checkouts/rebases: table, no list. Test in Task 3.
- Night commit after midnight before `dayBoundary`: stays in previous work day's table. Test in Task 3.
- Message with no emoji and no SST id: copied unchanged. Test in Task 2.

---

### Task 1: Move time model to `src/worktime.ts`

**Files:**
- Create: `src/worktime.ts`, `test/worktime.test.ts`
- Modify: `.claude/skills/git-worklog/scripts/worklog.mts` (import from `../../../../src/worktime.ts`, re-export names its tests import)

**Interfaces:**
- Produces: `toLocalEvent(event: WorkEventInput): LocalEvent` where `WorkEventInput = { type: string; timestamp: string | Date; repoName: string; message?: string; toBranch?: string; branch?: string }`; `splitSquash`, `linkWipFollowUps`, `workDate`, `onWorkDay`, `at`, `subtract`, `parseRanges`, `hoursFor(config: WorklogConfig, date, lunchOverride)`, `planBlocks(date, commits, hours, startOverride, meetings, breaks, wip): DayPlan` with `DayPlan = { lunch: Interval; dayStart: Date; early: boolean; blocks: Block[]; asks: string[] }`, `Block = { ticket; meeting; from; to; start: Date; hours: number; commits: LocalEvent[] }`; `estimateDays(events: WorkEventInput[], config: WorklogConfig): Map<string, TicketEstimate[]>` with `TicketEstimate = { ticket: string; hours: number }`, keys are work dates, tickets in first-appearance order, 0 h tickets and meetings dropped.

- [ ] Step 1: failing jest test `estimateDays sums quarter-rounded blocks per ticket`: config `{ default: { start: '08:00', lunch: { start: '12:00', minutes: 30 } } }`, commits Mon 2026-10-26 `09:00 SST-1: a`, `13:00 SST-2: b`, `13:30 SST-1: c` -> `[{ticket:'SST-1',hours:1.5},{ticket:'SST-2',hours:3.5}]`.
- [ ] Step 2: failing test `estimateDays keys night work by work day` (commit 2026-10-27 01:00 with boundary 05:00 -> key `2026-10-26`).
- [ ] Step 3: move functions/types; `planDay` in skill formats `planBlocks` result to identical text; `hoursFor` error says `in the config file`.
- [ ] Step 4: `npm test` and `npm run typecheck` green.
- [ ] Step 5: commit.

### Task 2: Copy text rule

**Files:** Modify `src/formatter.ts`; Test `test/formatter.test.ts`

**Interfaces:** Produces `copyText(message: string): string`.

- [ ] Step 1: failing tests: `👷 SST-10975: switch client and qa` -> `switch client and qa`; `🔖 v0.7.15` -> `v0.7.15`; `fixup! ✨ SST-11002: x` -> `x`; `Merged PR 61057: create car from model` unchanged; `♻️ SST-1: a` (emoji with variation selector) -> `a`.
- [ ] Step 2: implement with `\p{Extended_Pictographic}` plus `️`/ZWJ sequences.
- [ ] Step 3: green, commit.

### Task 3: HTML format

**Files:** Create `src/html.ts`; Modify `src/output.ts`, `src/config.ts` (`Config.worklog?: WorklogConfig`), `src/index.ts` (pass worklog to renderer); Test `test/html.test.ts`, `test/output.test.ts`

**Interfaces:**
- Consumes: `buildDocument`-style rows, `copyText`, `estimateDays`, `workDate`.
- Produces: `formatHtml(entries: TimelineEntry[], range: DateRange, worklog?: WorklogConfig): string`; `FormatSpec.render` gains `worklog` argument; `--format html`, extension `html`.

- [ ] Step 1: failing tests: one `<table>` per day and `<hr>` between days; `<li>SST-1 - 1.5 h</li>` under table; no `<ul>` without worklog; `<script>` in message escaped (no raw `<script>alert`); copy payload equals `copyText(message)`; checkout-only day has table and no list; 01:00 commit sits in previous work day's section; `formatFromPath('x.html') === 'html'`.
- [ ] Step 2: implement page (rows rendered server-side as escaped HTML; inline script only handles ticks, copy and hide-done; ticks saved via File System Access API like release checklist).
- [ ] Step 3: green, build, run `git-time-tracker --date 2026-11-24 --out` + `--format html`, open check.
- [ ] Step 4: README (format list, html section), commit.
