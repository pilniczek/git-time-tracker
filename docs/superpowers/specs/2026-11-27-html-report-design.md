# HTML report with per-ticket time estimates - design

## Intent

Developer wants rich daily report to fill timesheet/calendar from. Per day: commits table to remember what was done, ticks to track what is already logged, copy button for clean commit text, and estimated time per ticket.

## Goals

- New output format `html` (`--format html`, `--out report.html`).
- One table per day. Rows and columns same as `markdown` (Time, Repository, Type, Detail), plus:
  - checkbox at row start
  - copy button on commit rows: copies text after `SST-<id>:` prefix, else whole message; leading emoji always dropped
- Under each table: unordered list `SST-xxxxx - <estimate>`, one item per ticket, quarter-hour rounding.
- `<hr>` between days.
- Ticks persist inside HTML file itself (File System Access API, Chrome/Edge), same mechanism as release checklist page.
- Time model moves from skill script into tracker `src/`; one copy shared by report and `git-worklog` skill.

## Non-goals

- No ASK handling in report (no gap, early start, WIP or break warnings). Commits table is the memory aid.
- No meetings/breaks input for report.
- No repo/status filters.
- No change to rebase handling.

## Anti-goals

- Report and worklog skill computing different numbers for same input.
- Ticks lost on reload.

## Approaches

1. **Move time model into `src/` (picked).** New `src/worktime.ts` holds pure time model. HTML formatter uses it; skill script imports it from `dist/`. One copy, cannot drift. Cost: bigger change, skill tests must stay green.
2. Simplified copy in HTML formatter (previous commit to commit, minus lunch, no squash/WIP rules). Fast, but numbers differ from worklog and two copies drift. Rejected.

## Design

### Time model (`src/worktime.ts`)

Moved from `.claude/skills/git-worklog/scripts/worklog.mts` unchanged in behaviour:

- ticket resolution: commit SST id > branch SST id > `n/a`
- squash/replay exclusion (`TMP`, amend bursts within 2 min, repeated messages)
- WIP linking to next non-WIP commit on same repo and branch, WIP carried into next work day
- work day by `dayBoundary` (default `05:00`), hours per weekday from `worklog` config, lunch subtracted
- commit closes work since previous commit; day's first commit counts from configured start (or from itself when earlier)
- block edges rounded to quarter hour

Core returns structured blocks (ticket, from, to, hours, commits) plus ASK notes. Skill `sessions` command formats them as text exactly as today; report sums block hours per ticket and ignores ASK notes.

Skill script keeps CLI, config writing, `render`, `validate`, `splitAtMidnight`; it imports moved functions from `dist/worktime.js` and re-exports the ones its tests use.

### Config

`Config` (runtime) gains optional `worklog` from config file. No `worklog` section: report renders tables without estimate lists.

### HTML formatter

- Registered in `FORMATS` (`src/output.ts`) with extension `html`.
- Uses `buildDocument` rows so columns and labels match table/markdown.
- Days grouped by work day (`dayBoundary`), so table and its estimate list cover same commits. Without `worklog` config, calendar day (as markdown).
- Empty day: heading + "No events.", no list.
- Rows tagged with stable id (`date|time|repo|hash|type`) for tick state.
- Self-contained page: inline CSS (light/dark via `prefers-color-scheme`), inline JS, no external assets. Commit text inserted via `textContent`, never `innerHTML`, embedded JSON escapes `<`.
- Header bar: done counter + meter, "Hide done" toggle, save status line.

### Copy text rule

1. Strip leading `fixup! ` / `amend! ` / `squash! ` markers.
2. Strip leading emoji (and following space).
3. If message has `SST-<digits>:` prefix, take text after it (trimmed).

Examples: `👷 SST-10975: switch client and qa` -> `switch client and qa`; `🔖 v0.7.15` -> `v0.7.15`; `fixup! ✨ SST-11002: x` -> `x`; `Merged PR 61057: create car from model` unchanged.

## Left to builder

- Exact CSS, layout of header bar.
- Estimate formatting (`2 h 15 min` vs `2.25 h`): use `2.25 h` to match worklog `duration (h)`.
- Range scope for WIP follow-ups: report uses only events in requested range.
