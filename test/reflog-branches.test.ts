import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { dayRange } from '../src/config';
import { readReflog } from '../src/reflog';

const DAY = '2026-04-22';
const EMAIL = 'me@example.com';

function git(cwd: string, ...args: string[]): void {
  const result = spawnSync(
    'git',
    [
      '-c', 'user.name=Me',
      '-c', `user.email=${EMAIL}`,
      '-c', 'commit.gpgsign=false',
      '-c', 'core.hooksPath=/dev/null',
      '-c', 'init.defaultBranch=main',
      ...args,
    ],
    {
      cwd,
      encoding: 'utf8',
      env: { ...process.env, GIT_COMMITTER_DATE: `${DAY}T10:00:00+0200`, GIT_AUTHOR_DATE: `${DAY}T10:00:00+0200` },
    },
  );
  if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
}

describe('readReflog across branches and worktrees', () => {
  let tmp: string;
  let repo: string;

  beforeAll(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gtt-branches-'));
    repo = path.join(tmp, 'repo');
    fs.mkdirSync(repo);
    git(repo, 'init', '-q');
    git(repo, 'commit', '-q', '--allow-empty', '-m', 'main work');
    git(repo, 'worktree', 'add', '-q', '-b', 'feature/x', path.join(tmp, 'wt'));
    git(path.join(tmp, 'wt'), 'commit', '-q', '--allow-empty', '-m', 'worktree work');
  });

  afterAll(() => {
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('includes commits made in a linked worktree', () => {
    const subjects = readReflog(repo, dayRange(DAY), EMAIL).map((e) => e.subject);
    expect(subjects).toContain('commit: worktree work');
  });

  it('reports each commit once even though HEAD and branch reflogs both record it', () => {
    const subjects = readReflog(repo, dayRange(DAY), EMAIL).map((e) => e.subject);
    expect(subjects.filter((s) => s === 'commit: worktree work')).toHaveLength(1);
    expect(subjects.filter((s) => s === 'commit (initial): main work')).toHaveLength(1);
  });

  it('tags commits with the branch whose reflog recorded them', () => {
    const entry = readReflog(repo, dayRange(DAY), EMAIL).find(
      (e) => e.subject === 'commit: worktree work',
    );
    expect(entry?.branch).toBe('feature/x');
  });
});

describe('readReflog git log fallback for commits without a reflog trace', () => {
  let tmp: string;
  let repo: string;

  beforeAll(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gtt-fallback-'));
    const elsewhere = path.join(tmp, 'elsewhere');
    repo = path.join(tmp, 'repo');
    fs.mkdirSync(elsewhere);
    git(elsewhere, 'init', '-q');
    git(elsewhere, '-c', 'user.email=other@example.com', 'commit', '-q', '--allow-empty', '-m', 'colleague work');
    git(elsewhere, 'commit', '-q', '--allow-empty', '-m', 'work from a deleted worktree');
    git(elsewhere, '-c', 'user.email=other@example.com', 'commit', '-q', '--allow-empty', '-m', 'colleague tip');
    git(tmp, 'clone', '-q', elsewhere, repo);
    git(repo, 'commit', '-q', '--allow-empty', '-m', 'local work');
  });

  afterAll(() => {
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('adds my commits that only git log can see, dated by committer date', () => {
    const entry = readReflog(repo, dayRange(DAY), EMAIL).find(
      (e) => e.subject === 'commit: work from a deleted worktree',
    );
    expect(entry?.timestamp).toBe('2026-04-22 10:00:00 +0200');
  });

  it('skips other authors in the fallback', () => {
    const subjects = readReflog(repo, dayRange(DAY), EMAIL).map((e) => e.subject);
    expect(subjects.some((s) => s.includes('colleague work'))).toBe(false);
  });

  it('does not duplicate commits the reflog already recorded', () => {
    const subjects = readReflog(repo, dayRange(DAY), EMAIL).map((e) => e.subject);
    expect(subjects.filter((s) => s.endsWith('local work'))).toHaveLength(1);
  });
});
