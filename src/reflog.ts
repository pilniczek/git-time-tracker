import * as fs from 'node:fs';
import * as path from 'node:path';
import { spawnSync } from 'node:child_process';
import type { DateRange } from './config';
import { gitBin } from './platform';
import type { RawReflogEntry } from './events';

// %gd with --date=iso yields "HEAD@{2026-04-07 14:58:32 +0200}" — the actual
// event timestamp, not the commit author date. This is what we want for ordering.
const FORMAT = '%H|%gd|%gs|%an|%ae';
const MIN_FIELDS = 5;

const BRANCH_PREFIX = 'refs/heads/';

function runGit(repoPath: string, args: string[]): string | undefined {
  const result = spawnSync(gitBin, args, { cwd: repoPath, encoding: 'utf8', timeout: 10_000 });
  return result.status === 0 ? result.stdout : undefined;
}

function linkedWorktreeHeads(repoPath: string): string[] {
  const commonDir = runGit(repoPath, ['rev-parse', '--path-format=absolute', '--git-common-dir'])?.trim();
  if (!commonDir) return [];
  try {
    return fs
      .readdirSync(path.join(commonDir, 'worktrees'), { withFileTypes: true })
      .filter((d) => d.isDirectory() && fs.existsSync(path.join(commonDir, 'worktrees', d.name, 'logs', 'HEAD')))
      .map((d) => `worktrees/${d.name}/HEAD`);
  } catch {
    return [];
  }
}

function localBranchRefs(repoPath: string): string[] {
  const out = runGit(repoPath, ['for-each-ref', '--format=%(refname)', BRANCH_PREFIX]) ?? '';
  return out.split('\n').filter(Boolean);
}

function readRefReflog(repoPath: string, ref: string): string | undefined {
  const result = spawnSync(
    gitBin,
    [
      'log',
      '-g',
      `--format=${FORMAT}`,
      '--date=iso',
      // --author and --after/--before are intentionally omitted: both use the
      // commit author date, which is wrong for CHECKOUT/MERGE/REBASE events.
      // Date and author filtering is done in parseReflogOutput instead.
      ref,
      '--',
    ],
    {
      cwd: repoPath,
      encoding: 'utf8',
      timeout: 10_000,
    },
  );

  if (result.status !== 0 || !result.stdout) {
    if (result.stderr && result.status !== 0) {
      const stderr = String(result.stderr).trim();
      // Empty repos (no HEAD yet) are not an error — just skip quietly.
      const isEmptyRepo = /unknown revision|ambiguous argument 'HEAD'/.test(stderr);
      if (!isEmptyRepo) {
        console.error(`git-time-tracker: ${repoPath}: ${stderr}`);
      }
    }
    return undefined;
  }
  return result.stdout;
}

function dedupeKey(entry: RawReflogEntry): string {
  return `${entry.hash}|${entry.timestamp}|${entry.subject}|${entry.isSeed ? 'seed' : ''}`;
}

export function readReflog(
  repoPath: string,
  range: DateRange,
  authorEmail: string,
): RawReflogEntry[] {
  const refs = ['HEAD', ...linkedWorktreeHeads(repoPath), ...localBranchRefs(repoPath)];
  const unique = new Map<string, RawReflogEntry>();

  for (const ref of refs) {
    const raw = readRefReflog(repoPath, ref);
    if (!raw) continue;
    const branch = ref.startsWith(BRANCH_PREFIX) ? ref.slice(BRANCH_PREFIX.length) : undefined;
    for (const entry of parseReflogOutput(raw, repoPath, range, authorEmail)) {
      const tagged = branch && /^commit[:\s(]/.test(entry.subject) ? { ...entry, branch } : entry;
      const key = dedupeKey(tagged);
      if (!unique.get(key)?.branch) unique.set(key, tagged);
    }
  }

  const seen = new Set([...unique.values()].map((e) => e.hash));
  const missing = readCommitLog(repoPath, range, authorEmail).filter((e) => !seen.has(e.hash));
  return [...unique.values(), ...missing];
}

function readCommitLog(repoPath: string, range: DateRange, authorEmail: string): RawReflogEntry[] {
  const out = runGit(repoPath, [
    'log',
    '--all',
    '--format=%H|%cd|%ae|%s',
    '--date=iso',
    `--since=${range.from} 00:00:00`,
    `--until=${range.to} 23:59:59`,
  ]);
  if (!out) return [];
  return out
    .split('\n')
    .map((line) => line.split('|'))
    .filter((parts) => parts.length >= 4)
    .map(([hash = '', timestamp = '', email = '', ...subject]) => ({ hash, timestamp, email, message: subject.join('|') }))
    .filter((c) => c.email === authorEmail && inDateRange(c.timestamp, range))
    .map((c) => ({ hash: c.hash, subject: `commit: ${c.message}`, timestamp: c.timestamp, repoPath }));
}

interface ParsedLine {
  hash: string;
  subject: string;
  timestamp: string;
  authorEmail: string;
}

/**
 * Splits one formatted reflog line. The %gs field may contain pipes, so we
 * anchor to the first two and last two fields and rejoin what's in between.
 * Format: %H | %gd | %gs | %an | %ae  (5 fields, but %gs may embed extra `|`)
 */
function parseLine(line: string): ParsedLine | null {
  const parts = line.split('|');
  if (parts.length < MIN_FIELDS) return null;

  const hash = parts[0];
  const selector = parts[1];
  const authorEmail = parts[parts.length - 1];
  const subject = parts.slice(2, -2).join('|');

  const tsMatch = /\{(.+)\}/.exec(selector);
  if (!tsMatch) return null;

  return { hash, subject, timestamp: tsMatch[1], authorEmail };
}

function matchesAuthor(parsed: ParsedLine, authorEmail: string | undefined): boolean {
  // Commit events must match the configured author. Non-commit events
  // (checkout/merge/rebase) are always the current user's own actions — the
  // local reflog records every HEAD movement this user made regardless of
  // the commit's author — so the author check is skipped for those.
  //
  // Fail-closed: `authorEmail === undefined` means "no filter" (test path);
  // an empty string is treated as an un-matchable author so an accidentally-
  // lost email drops all commits rather than leaking other authors'. The
  // production path is guarded further upstream in index.ts so this branch
  // is defence-in-depth.
  const isCommitEvent = /^commit[:\s(]/.test(parsed.subject);
  if (isCommitEvent && authorEmail !== undefined && parsed.authorEmail !== authorEmail) {
    return false;
  }
  return true;
}

function isCheckoutSubject(subject: string): boolean {
  return /^checkout: moving from /.test(subject);
}

function toEntry(parsed: ParsedLine, repoPath: string, isSeed = false): RawReflogEntry {
  return {
    hash: parsed.hash,
    subject: parsed.subject,
    timestamp: parsed.timestamp,
    repoPath,
    ...(isSeed ? { isSeed: true } : {}),
  };
}

/**
 * A reflog timestamp is "2026-04-07 14:58:32 +0200", so the first 10 chars are
 * the local calendar day and ISO strings compare correctly as plain strings.
 */
function inDateRange(timestamp: string, range: DateRange): boolean {
  const day = timestamp.slice(0, 10);
  return day >= range.from && day <= range.to;
}

/**
 * Walks the reflog (which `git log -g` returns newest-first) and emits:
 *   - every entry whose timestamp falls within the requested date range, and
 *   - one seed entry: the most recent `checkout: moving from …` *before* the
 *     window, used by `annotateCommitBranches` to know what branch HEAD was
 *     on when the window began. Without it, commits made before any in-window
 *     checkout (very common — e.g. WIP after a rebase the day before) can't
 *     be attributed to a branch and their detail column loses the suffix.
 *
 * The seed is *only* a `checkout: moving from …` line — pull/rebase/merge
 * subjects are skipped so we land on something that genuinely sets the
 * tracked branch. CHECKOUT_DETACHED is included intentionally: if the user
 * was on detached HEAD entering the window, we want to clear branch state, not
 * inherit a stale one.
 *
 * One seed for the whole range is enough regardless of its length: days after
 * the first inherit branch state from the in-window events preceding them.
 */
export function parseReflogOutput(
  raw: string,
  repoPath: string,
  range?: DateRange,
  authorEmail?: string,
): RawReflogEntry[] {
  const entries: RawReflogEntry[] = [];
  let enteredWindow = !range;

  for (const line of raw.split('\n')) {
    if (!line) continue;
    const parsed = parseLine(line);
    if (!parsed) continue;

    const inWindow = !range || inDateRange(parsed.timestamp, range);

    if (inWindow) {
      enteredWindow = true;
      if (!matchesAuthor(parsed, authorEmail)) continue;
      entries.push(toEntry(parsed, repoPath));
      continue;
    }

    // Out of window. While we haven't reached the window yet (entries newer
    // than the requested date), keep walking. Once we've passed through the
    // window, the next checkout we find is our seed.
    if (!enteredWindow) continue;
    if (isCheckoutSubject(parsed.subject)) {
      entries.push(toEntry(parsed, repoPath, true));
      break;
    }
  }

  return entries;
}
