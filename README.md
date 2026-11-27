# git-time-tracker

A daily work timeline built from git history across multiple repositories — retroactive, local, zero upfront setup.

Tracks commits (including amends), branch checkouts, merges, and rebases by reading `git reflog`. Works on any existing repository; no hooks or configuration required before you start using it.

## Requirements

- Node.js 24+ (managed via `.nvmrc` / `nvm`)
- Git in your `PATH`
- `git config user.email` set (global or per-repo) — the timeline is scoped to *your* commits, so the tool refuses to analyze reflogs without one. Set it once with `git config --global user.email "you@example.com"`.

## Installation

```sh
npm install
npm run build
npm link          # makes git-time-tracker available globally
```

## First-time setup

Run the interactive wizard once:

```sh
git-time-tracker --init
```

It will ask you for the root directories that contain your git repositories, whether you want working hours for the [`git-worklog` skill](#worklog-skill) (start of work, lunch and day boundary, Enter accepts the defaults), write a config file, and run discovery automatically. After that, the tool is ready to use.

### WSL

Install and run the tool from **inside WSL** — not native Windows. You can mix Linux-native and Windows-side root directories, because WSL mounts Windows drives under `/mnt/`:

- Linux-native: `/home/<user>/Projects_ubuntu`
- Windows through WSL: `/mnt/c/Users/<user>/Projects_win`

In the timeline output, `/mnt/c/Users/...` paths are rendered as `C:\Users\...` for readability; the config file keeps them in `/mnt/` form.

## Usage

```sh
# Today's timeline (default)
git-time-tracker

# Specific date
git-time-tracker --date 2026-04-21

# Date range, grouped per day
git-time-tracker --from 2026-04-01 --to 2026-04-21

# Everything since a date (ends today)
git-time-tracker --from 2026-04-01

# Write the result to a gitignored file instead of stdout
git-time-tracker --from 2026-04-01 --to 2026-04-21 --out

# Interactive browser UI (date picker, repo filters)
git-time-tracker --ui

# UI opened on a specific day
git-time-tracker --ui --date 2026-04-21

# Machine-readable output
git-time-tracker --format json
git-time-tracker --format csv
git-time-tracker --format markdown
git-time-tracker --format html --out

# Disable ANSI colours
git-time-tracker --no-color
```

## All options

| Flag | Description |
|---|---|
| `--date <YYYY-MM-DD>` | Single date to query (default: today) |
| `--from <YYYY-MM-DD>` | Range start, inclusive. Without `--to`, the range ends today |
| `--to <YYYY-MM-DD>` | Range end, inclusive. Requires `--from` |
| `--out [path]` | Write the result to a file instead of stdout (see [Report files](#report-files)) |
| `--ui` | Open interactive web UI in browser, starting on `--date` / `--from` (default: today) |
| `--port <n>` | Port for web server (default: `3456`) |
| `--format <fmt>` | `table` (default), `json`, `csv`, `markdown`, or `html` |
| `--no-color` | Disable ANSI colours |
| `--discover` | Scan `roots[]` for git repositories and save them to config |
| `--dir <path>` | Add a root directory for this invocation (can be repeated) |
| `--init` | Interactive setup wizard (runs `--discover` automatically) |
| `--help` | Show usage |

## Date ranges

`--from` / `--to` are both inclusive. `--from` on its own means "since that date", ending today.

`--date` is shorthand for a one-day range and cannot be combined with `--from` / `--to` - the tool errors out instead of guessing which one wins. Malformed or calendar-invalid dates (`2026-02-30`, `22-04-2026`) are rejected too.

In range mode, `table` and `markdown` output is grouped per day, with a per-day event count and a grand total that also reports how many days actually had activity:

```text
Git Time Tracker — 2026-04-20 .. 2026-04-22
═══════════════════════════════════════════════════════════════════════════════════════
 TIME     REPOSITORY                   TYPE                DETAIL
───────────────────────────────────────────────────────────────────────────────────────
── 2026-04-20 Mon ─────────────────────────────────────────────────────────────────────
 09:12    my-app                       CHECKOUT            feature/auth
 09:45    my-app                       COMMIT              Add JWT middleware
 2 events across 1 repository

── 2026-04-21 Tue ─────────────────────────────────────────────────────────────────────
  No events.

── 2026-04-22 Wed ─────────────────────────────────────────────────────────────────────
 10:31    api-service                  COMMIT              Fix rate limiter config
 1 event across 1 repository
───────────────────────────────────────────────────────────────────────────────────────
 3 events across 2 repositories, 2 active days of 3
```

Days with no activity are printed explicitly - in a timesheet, an empty Tuesday is information.

Grouping is driven by the data, not the flags: headings and per-day counts appear whenever the output covers more than one day. A single date therefore reads exactly as it always has - but if a `--date` run happens to contain an event from a neighbouring day (possible when a repository's git offset differs from your machine's), both days get labelled instead of being merged under the requested date.

`markdown` carries the very same fixed-width layout, wrapped in a fenced block so it stays monospace and keeps its column alignment. Only the title is lifted out into a `#` heading:

````markdown
# Git Time Tracker — 2026-04-20 .. 2026-04-22

```text
═══════════════════════════════════════════════════════════════════════════════════════
 TIME     REPOSITORY                   TYPE                DETAIL
───────────────────────────────────────────────────────────────────────────────────────
── 2026-04-20 Mon ─────────────────────────────────────────────────────────────────────
 09:12    my-app                       CHECKOUT            feature/auth
 09:45    my-app                       COMMIT              Add JWT middleware
 2 events across 1 repository

── 2026-04-21 Tue ─────────────────────────────────────────────────────────────────────
  No events.
───────────────────────────────────────────────────────────────────────────────────────
 2 events across 1 repository, 1 active day of 3
```
````

A GFM pipe table was deliberately rejected: it reflows the columns to fit the widest cell and cannot show the day rules, so long branch names make it unreadable. The fenced block is byte-identical to what the terminal prints (minus ANSI colours), which also means both formats are one implementation - `formatMarkdown` embeds the table renderer's own output rather than re-describing the layout.

`html` is a standalone page for filling a timesheet. Per day:

- table with same rows and columns as `markdown`, plus checkbox at row start
- copy button at start of commit message: copies `<repo>: <message>`, message without leading `fixup!`/`amend!`/`squash!`, emoji and `SST-<id>:` prefix (`👷 SST-10975: switch client and qa` in `dise-app` -> `dise-app: switch client and qa`, `🔖 v0.7.15` -> `dise-lib-ui: v0.7.15`)
- list `SST-<id> - <hours> h` left of table, sticky while table scrolls: estimated time per ticket (`none?` when day has no commits), quarter hours, same time model as [`git-worklog` skill](#worklog-skill) (`src/worktime.ts`) without its `ASK` corrections; only when config has `worklog` section
- `<hr>` between days

With `worklog` config, days split at `dayBoundary` (night work stays under evening before), so table and estimates cover same commits. Ticks are saved into the HTML file itself: Chrome or Edge asks once for write access to the file on first tick; other browsers show it read-only.

`json` and `csv` stay flat, since each row already carries its own date. The CSV has a `date` column alongside the full ISO `time`, so a range export pivots per day in a spreadsheet.

## Report files

`--out` writes the rendered result to a file instead of stdout, and prints a one-line confirmation with the path and totals. ANSI colours are always stripped from file output.

Bare `--out` writes into the `reports/` directory of the git-time-tracker checkout:

```text
git-time-tracker/
  reports/                        <- gitignored
    2026-04-01_2026-04-21.md
    2026-04-22.md
```

The file is named after the range (`<from>_<to>.<ext>`), or just the day for a single date. `reports/` is listed in this repository's `.gitignore`, and the tool also drops a `reports/.gitignore` containing `*` on first write - so generated timelines stay out of git even if the package is vendored into a repository whose `.gitignore` it does not control.

Bare `--out` defaults to `--format markdown`. With an explicit path, the format is inferred from the extension (`.md`, `.json`, `.csv`, `.txt`, `.html`); an explicit `--format` always wins:

```sh
git-time-tracker --from 2026-04-01 --to 2026-04-21 --out ~/timesheets/april.csv
```

`--out` is ignored by `--ui`, which serves the timeline over HTTP instead. `--format` values other than the five listed are rejected with an error rather than silently falling back.

## Config file

The config file is created automatically by `--init`. You can also edit it by hand.

| Platform | Location |
|---|---|
| Windows | `%APPDATA%\git-time-tracker\config.json` |
| macOS / Linux / WSL | `~/.config/git-time-tracker/config.json` |

```json
{
  "roots": [
    "C:\\Users\\<user>\\Projects_win"
  ],
  "repos": [
    "C:\\Users\\<user>\\Projects_win\\api-service",
    "C:\\Users\\<user>\\Projects_win\\my-app"
  ],
  "maxDepth": 5,
  "port": 3456,
  "worklog": {
    "dayBoundary": "05:00",
    "default": { "start": "08:00", "lunch": { "start": "12:00", "minutes": 30 } },
    "days": { "mon": { "start": "07:00" } }
  }
}
```

`roots` — directories to scan when you run `--discover`.

`repos` — the discovered repository paths. Populated by `--discover`. If empty, the tool exits with a helpful error.

`maxDepth` — how many directory levels deep to look for git repositories (default: `5`).

Run `git-time-tracker --discover` after adding new projects to update `repos`.

`worklog` - optional working hours for the [`git-worklog` skill](#worklog-skill) and the `html` estimates. Other formats ignore this key, and `--init` keeps an existing `worklog` section when you run it again.

## Example output

```text
Git Time Tracker — 2026-04-22
═══════════════════════════════════════════════════════════════════════════════════════
 TIME     REPOSITORY                   TYPE                DETAIL
───────────────────────────────────────────────────────────────────────────────────────
 09:12    my-app                       CHECKOUT            feature/auth
 09:45    my-app                       COMMIT              Add JWT middleware
 10:03    api-service                  CHECKOUT            fix/rate-limit
 10:31    api-service                  COMMIT              Fix rate limiter config
 10:45    api-service                  COMMIT (amend)      Fix rate limiter config + tests
 11:05    my-app                       CHECKOUT (detached) d0b9e0d
 11:20    my-app                       CHECKOUT            main
 11:35    my-app                       COMMIT (merge)      Merge branch 'feature/auth' into main
───────────────────────────────────────────────────────────────────────────────────────
 8 events across 2 repositories
```

The `CHECKOUT` detail shows the **target branch only** — that's the branch you're starting work on. Starting new work implicitly ends the previous work at the preceding timestamp, so the `from` branch carries no information the timeline doesn't already encode.

## Events captured

| Reflog subject | Shown as |
|---|---|
| `commit: <msg>` | `COMMIT` |
| `commit (amend): <msg>` | `COMMIT (amend)` |
| `commit (initial): <msg>` | `COMMIT (initial)` |
| `commit (merge): <msg>` | `COMMIT (merge)` — e.g. committing after resolving a merge conflict |
| `checkout: moving from <A> to <branch>` | `CHECKOUT`, hidden when `<branch>` is `main` or `master` |
| `checkout: moving from <A> to <sha>` | hidden - detached HEAD (full or abbreviated SHA) |
| `merge <branch>: <msg>` | `MERGE` |
| `rebase -i (finish): returning to refs/heads/<b>` | `REBASE` |

Reset events are excluded — they are internal operations, not work milestones.

Hidden checkouts still set the current branch for later commits; they are only left out of the output.

### WIP commits

Commits whose message is exactly `WIP` or `wip` have the branch name appended in the detail column so you can tell multiple in-flight branches apart:

```text
 16:02    my-app               COMMIT             WIP (feature/auth)
 17:30    my-app               COMMIT (amend)     WIP (feature/auth)
```

The branch is resolved from the preceding `CHECKOUT` event in the timeline when available, or by looking up the commit in the repo's branches as a fallback.

## Worklog skill

`git-worklog` is a Claude Code skill in `.claude/skills/git-worklog` that turns the timeline into calendar entries: one row per block of work on one ticket, with date, start, `SST-` ticket ID, description and duration. Ask Claude Code in this repository for a worklog, e.g. `/git-worklog 2026-10-12 - 2026-10-29`. The table lands in `reports/worklog-<from>_<to>.md`.

Each description has two paragraphs: the original commit messages as a reminder for the developer, then a plain Czech summary for readers who do not develop software.

```mermaid
flowchart LR
  T[git-time-tracker<br>--format json] --> S[sessions:<br>day plans]
  S --> A{ASK lines?}
  A -- yes --> U[user answers:<br>start, meeting, break, WIP]
  U --> S
  A -- no --> E[Claude writes<br>entries.json]
  E --> R[render:<br>validate + split at midnight]
  R --> M[reports/worklog-*.md]
```

### Time model

- A commit closes work: the time since the previous commit belongs to its ticket. The day's first commit takes the time since the configured start, and the day ends at its last commit.
- Checkouts, merges, rebases and squashing are not work. WIP commits count toward the next non-WIP commit on the same branch.
- A work day runs from one `dayBoundary` to the next, so night work after midnight belongs to the evening it started.
- Lunch is deducted from the block that spans it.
- The skill asks when the first commit lands before the configured start, when over 2 h pass between commits (meeting or break), and when a WIP has no follow-up commit.
- Blocks are at most 4 h. An entry crossing midnight becomes two rows, one per calendar date, marked `(část 1)` and `(část 2)`.

The full rules live in [`SKILL.md`](.claude/skills/git-worklog/SKILL.md).

### Working hours

`--init` writes the first `worklog` section. Change it later by editing the [config file](#config-file) directly:

```json
"worklog": {
  "dayBoundary": "05:00",
  "default": { "start": "08:00", "lunch": { "start": "12:00", "minutes": 30 } },
  "days": {
    "mon": { "start": "07:00" },
    "wed": { "lunch": { "start": "12:00", "minutes": 90 } }
  }
}
```

| Key | Meaning |
|---|---|
| `dayBoundary` | When a work day ends (`HH:MM`, default `05:00`). Commits before it count toward the previous day. |
| `default` | Usual start of work and lunch (start and length in minutes). Optional when every working weekday is listed in `days`. |
| `days` | Overrides per weekday (`mon`..`sun`), field by field. A weekday with no entry uses `default`. |

### Commands

The skill runs these through `npm run worklog --` (from the repository root); you rarely need them yourself.

| Command | Purpose |
|---|---|
| `config --start 08:00 --lunch 12:00 --lunch-minutes 30` | Set `default` |
| `config --day mon --start 07:00` | Set one weekday; give only the values that differ (`--start`, `--lunch`, `--lunch-minutes`) |
| `config --day-boundary 05:00` | Set `dayBoundary` |
| `sessions --from D [--to D]` | Print day plans and ASK lines for a range of work days |
| `sessions ... --starts D=HH:MM,...` | Answer `ASK start` |
| `sessions ... --meetings D=HH:MM-HH:MM,...` | Add meetings (own `n/a` row) |
| `sessions ... --breaks D=HH:MM-HH:MM,...` | Add breaks (no row) |
| `sessions ... --lunches D=HH:MM/N,...` | Use a different lunch on one date |
| `render --from D [--to D] --entries file.json` | Validate entries and write the report |

Dates in `--starts`, `--meetings`, `--breaks` and `--lunches` are work days, so a range after midnight goes under the evening's date.

## Uninstall

Remove the global `npm link` binary created during installation:

```sh
npm run uninstall
```

The script runs `npm unlink -g git-time-tracker` and then prompts before deleting `~/.config/git-time-tracker/` (or `%APPDATA%\git-time-tracker\` on Windows). Pass `--yes` to skip the prompt.

## Development

```sh
# Type-check without building
npm run typecheck

# Run tests (Jest, then the worklog skill tests)
npm test

# Run only the worklog skill tests
npm run test:worklog

# Run tests with coverage
npm run test:coverage

# Build
npm run build

# Run directly (no build step)
npm run dev -- --date 2026-04-22
npm run dev -- --from 2026-04-01 --to 2026-04-22
```

Tests live in `test/` and use Jest + ts-jest. Each module has a dedicated test file (`config`, `discovery`, `events`, `formatter`, `platform`, `reflog`, `report`, `timeline`); `reflog.ts` is tested via `test/fixtures/reflog-samples.txt` (real reflog output samples) without mocking `child_process`. The worklog skill script is tested by `.claude/skills/git-worklog/scripts/worklog.test.mts` on Node's built-in test runner, and `npm run typecheck` also checks it.

## How it works

git-time-tracker uses `git log -g` (reflog walk) to read HEAD history for a given day window and author. This is the only way to capture both commits and branch checkouts retroactively without any prior setup - the reflog is always written by Git itself.

Reflogs read per repository:

- `HEAD` of the main checkout
- `HEAD` of every linked worktree (`git worktree add`, e.g. `.claude/worktrees/*`) - each worktree keeps its own HEAD reflog
- every local branch (`refs/heads/*`) - lives in the main `.git`, so it survives a deleted worktree until the branch itself is deleted; commits found here carry that branch name

A commit recorded by several reflogs is shown once.

Fallback: `git log --all` by committer date adds your commits with no reflog trace in the window (worktree and branch both deleted, or committed on another machine). These rows have no checkout or branch context.

The author is resolved automatically from `git config user.email`, so each developer sees only their own activity:

- Commits (`COMMIT`, `COMMIT_AMEND`, `COMMIT_INITIAL`, `COMMIT_MERGE`) are matched against your email — anything authored by someone else (e.g. commits that passed through your HEAD via `git pull` / `git fetch` / `git reset`) is dropped before it reaches the timeline.
- Checkouts, merges, and rebases are never author-filtered: the reflog is local to your clone, so those entries always represent actions you performed yourself.
- If `git config user.email` is empty, analysis paths (`git-time-tracker`, `git-time-tracker --ui`) exit with an error rather than run with the filter disabled.

Timestamps are kept in the local timezone offset reported by Git (`%ai`), matching exactly what you see in `git reflog`.

Discovery (`--discover`) does a one-time recursive scan of your root directories, skipping `node_modules`, `vendor`, `dist`, and other build artifacts, and stops recursing when it finds a `.git` directory. The result is stored in the config file and reused on every subsequent run.
