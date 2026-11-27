import type { Weekday, WorkHours, WorklogConfig } from './config';

export interface WorkEventInput {
  type: string;
  timestamp: string | Date;
  repoName: string;
  message?: string;
  toBranch?: string;
  branch?: string;
}

export interface LocalEvent {
  at: Date;
  repo: string;
  type: string;
  detail: string;
  ticket: string;
  ticketSource: 'commit' | 'branch' | 'none' | 'wip';
  isCommit: boolean;
  branch: string;
  followUp?: LocalEvent;
}

export interface Interval {
  from: Date;
  to: Date;
}

interface Piece extends Interval {
  ticket: string;
  meeting: boolean;
  commits: LocalEvent[];
}

export interface Block extends Piece {
  start: Date;
  hours: number;
}

export interface DayPlan {
  lunch: Interval;
  dayStart: Date;
  early: boolean;
  blocks: Block[];
  asks: string[];
}

export interface TicketEstimate {
  ticket: string;
  hours: number;
}

const TICKET = /SST-\d+/;
export const WIP = /\bWIP\b/i;
const QUARTER_MS = 15 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
const LONG_GAP_MINUTES = 120;
const SQUASH_WINDOW_MS = 2 * 60 * 1000;
export const DEFAULT_DAY_BOUNDARY = '05:00';
const DAY_MS = 24 * 60 * MINUTE_MS;
export const WEEKDAYS: Weekday[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

export function localDate(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function localTime(d: Date): string {
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function at(date: string, time: string): Date {
  const [y, m, d] = date.split('-').map(Number);
  const [h, min] = time.split(':').map(Number);
  return new Date(y, m - 1, d, h, min);
}

export function nextDate(date: string): string {
  const d = at(date, '00:00');
  return localDate(new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1));
}

export function workDate(d: Date, boundary: string): string {
  const day = localDate(d);
  return localTime(d) < boundary ? localDate(new Date(at(day, '00:00').getTime() - DAY_MS / 2)) : day;
}

export function onWorkDay(date: string, time: string, boundary: string): Date {
  return time < boundary ? at(nextDate(date), time) : at(date, time);
}

export function clock(d: Date, date: string): string {
  return localDate(d) === date ? localTime(d) : `${localTime(d)} (${localDate(d)})`;
}

function roundQuarter(d: Date): Date {
  return new Date(Math.round(d.getTime() / QUARTER_MS) * QUARTER_MS);
}

function minutes(i: Interval): number {
  return (i.to.getTime() - i.from.getTime()) / MINUTE_MS;
}

function overlapMinutes(a: Interval, b: Interval): number {
  const from = Math.max(a.from.getTime(), b.from.getTime());
  const to = Math.min(a.to.getTime(), b.to.getTime());
  return Math.max(0, to - from) / MINUTE_MS;
}

export function subtract(span: Interval, holes: Interval[]): Interval[] {
  return holes
    .filter((h) => overlapMinutes(span, h) > 0)
    .sort((a, b) => a.from.getTime() - b.from.getTime())
    .reduce<Interval[]>(
      (parts, hole) => {
        const last = parts[parts.length - 1];
        const before = { from: last.from, to: new Date(Math.min(last.to.getTime(), hole.from.getTime())) };
        const after = {
          from: new Date(Math.min(Math.max(last.from.getTime(), hole.to.getTime()), last.to.getTime())),
          to: last.to,
        };
        return [...parts.slice(0, -1), before, after].filter((p) => minutes(p) > 0 || p.to === span.to);
      },
      [span],
    );
}

export function toLocalEvent(event: WorkEventInput): LocalEvent {
  const isCommit = event.type.startsWith('COMMIT');
  const branch = event.branch ?? event.toBranch ?? '';
  const fromCommit = isCommit ? event.message?.match(TICKET)?.[0] : undefined;
  const fromBranch = branch.match(TICKET)?.[0];
  const ticket = fromCommit ?? fromBranch ?? 'n/a';
  const ticketSource = fromCommit ? 'commit' : fromBranch ? 'branch' : 'none';
  return {
    at: new Date(event.timestamp),
    repo: event.repoName,
    type: event.type,
    detail: event.message ?? event.toBranch ?? '',
    ticket,
    ticketSource,
    isCommit,
    branch,
  };
}

function isTemporary(e: LocalEvent): boolean {
  return /^TMP\b/i.test(e.detail);
}

function isReplay(e: LocalEvent, earlier: LocalEvent[]): boolean {
  return (
    e.type === 'COMMIT' &&
    !/^(fixup|amend|squash)!/.test(e.detail) &&
    !WIP.test(e.detail) &&
    earlier.some((o) => o.repo === e.repo && o.detail === e.detail)
  );
}

function isAmendBurst(e: LocalEvent, all: LocalEvent[]): boolean {
  return (
    e.type === 'COMMIT_AMEND' &&
    all.some(
      (o) =>
        o !== e &&
        o.repo === e.repo &&
        o.type === 'COMMIT_AMEND' &&
        Math.abs(o.at.getTime() - e.at.getTime()) <= SQUASH_WINDOW_MS,
    )
  );
}

export function splitSquash(commits: LocalEvent[]): { work: LocalEvent[]; squash: LocalEvent[] } {
  const sorted = [...commits].sort((a, b) => a.at.getTime() - b.at.getTime());
  const squash = sorted.filter(
    (e, i) => isTemporary(e) || isReplay(e, sorted.slice(0, i)) || isAmendBurst(e, sorted),
  );
  return { work: sorted.filter((e) => !squash.includes(e)), squash };
}

export function byWorkDate(events: LocalEvent[], boundary: string): Map<string, LocalEvent[]> {
  return events.reduce((acc, e) => {
    const date = workDate(e.at, boundary);
    return acc.set(date, [...(acc.get(date) ?? []), e]);
  }, new Map<string, LocalEvent[]>());
}

export function parseRanges(date: string, ranges: string[], boundary: string): Interval[] {
  return ranges.map((range) => {
    const [start, end] = range.split('-');
    const from = onWorkDay(date, start, boundary);
    const to = onWorkDay(date, end, boundary);
    return { from, to: to < from ? new Date(to.getTime() + DAY_MS) : to };
  });
}

function carryWip(commits: LocalEvent[], wip: LocalEvent | undefined): LocalEvent[] {
  if (!wip) return commits;
  const firstDone = commits.findIndex((c) => !WIP.test(c.detail));
  return commits.map((c, i) =>
    i <= firstDone && c.ticket === 'n/a' ? { ...c, ticket: wip.ticket, ticketSource: 'wip' } : c,
  );
}

export function linkWipFollowUps(work: LocalEvent[]): LocalEvent[] {
  return work.map((e, i) => {
    if (!WIP.test(e.detail)) return e;
    const followUp = work
      .slice(i + 1)
      .find((o) => o.repo === e.repo && o.branch === e.branch && !WIP.test(o.detail));
    return followUp ? { ...e, followUp, ticket: followUp.ticket, ticketSource: followUp.ticketSource } : e;
  });
}

export function carriedWip(previousDay: LocalEvent[] | undefined): LocalEvent | undefined {
  const last = previousDay?.[previousDay.length - 1];
  return last && WIP.test(last.detail) ? last : undefined;
}

function mergePieces(pieces: Piece[]): Piece[] {
  return [...pieces]
    .sort((a, b) => a.from.getTime() - b.from.getTime())
    .reduce<Piece[]>((merged, piece) => {
      const prev = merged[merged.length - 1];
      const joins =
        prev && !prev.meeting && !piece.meeting && prev.ticket === piece.ticket &&
        prev.to.getTime() === piece.from.getTime();
      return joins
        ? [...merged.slice(0, -1), { ...prev, to: piece.to, commits: [...prev.commits, ...piece.commits] }]
        : [...merged, piece];
    }, []);
}

function toBlock(piece: Piece, lunch: Interval): Block {
  const span = { from: roundQuarter(piece.from), to: roundQuarter(piece.to) };
  return { ...piece, start: span.from, hours: (minutes(span) - overlapMinutes(span, lunch)) / 60 };
}

export function hoursFor(config: WorklogConfig, date: string, lunchOverride: string | undefined): WorkHours {
  const day = WEEKDAYS[at(date, '00:00').getDay()];
  const weekday = config.days?.[day];
  const lunch = lunchOverride
    ? { start: lunchOverride.split('/')[0], minutes: Number(lunchOverride.split('/')[1]) }
    : (weekday?.lunch ?? config.default?.lunch);
  const start = weekday?.start ?? config.default?.start;
  if (!start || !lunch) throw new Error(`no hours for ${day}: add worklog.default or worklog.days.${day} in the config file`);
  return { start, lunch };
}

export function planBlocks(
  date: string,
  commits: LocalEvent[],
  hours: WorkHours,
  startOverride: string | undefined,
  meetings: Interval[],
  breaks: Interval[],
  wip: LocalEvent | undefined,
): DayPlan {
  const lunchFrom = at(date, hours.lunch.start);
  const lunch = { from: lunchFrom, to: new Date(lunchFrom.getTime() + hours.lunch.minutes * MINUTE_MS) };
  const configured = at(date, startOverride ?? hours.start);
  const first = commits[0].at;
  const early = !startOverride && first < configured;
  const dayStart = first < configured ? first : configured;
  const asks: string[] = [];
  if (early) {
    asks.push(
      `ASK start: first commit ${localTime(first)} is before ${hours.start} - ask when work started, ` +
        `rerun with --starts ${date}=HH:MM`,
    );
  }
  commits
    .filter((c) => breaks.some((b) => c.at > b.from && c.at < b.to))
    .forEach((c) =>
      asks.push(
        `ASK break: commit ${clock(c.at, date)} ${c.repo} ${c.detail} falls inside a break - ` +
          'ask for the correct break range and rerun',
      ),
    );
  const labelled = carryWip(commits, wip);
  labelled
    .filter((c) => WIP.test(c.detail) && !c.followUp)
    .forEach((c) =>
      asks.push(
        `ASK wip: ${localTime(c.at)} ${c.repo} ${c.branch} has no later non-WIP commit on its branch - ask what it was`,
      ),
    );
  const pieces = labelled.flatMap((commit, i) => {
    const stretch = { from: i === 0 ? dayStart : labelled[i - 1].at, to: commit.at };
    const holes = [...meetings, ...breaks];
    const parts = subtract(stretch, holes);
    const workMinutes = parts.reduce((sum, p) => sum + minutes(p) - overlapMinutes(p, lunch), 0);
    const answered = holes.some((m) => overlapMinutes(stretch, m) > 0);
    if (!answered && workMinutes > LONG_GAP_MINUTES) {
      asks.push(
        `ASK gap: ${clock(stretch.from, date)}-${clock(stretch.to, date)} has ${Math.round(workMinutes)} min ` +
          `without commits before ${commit.ticket} - ask whether it was a meeting or a break and when, ` +
          `rerun with --meetings ${date}=HH:MM-HH:MM or --breaks ${date}=HH:MM-HH:MM`,
      );
    }
    return parts.map((p, j) => ({
      ...p,
      ticket: commit.ticket,
      meeting: false,
      commits: j === parts.length - 1 ? [commit] : [],
    }));
  });
  const meetingPieces = meetings.map((m) => ({ ...m, ticket: 'n/a', meeting: true, commits: [] }));
  const blocks = mergePieces([...pieces, ...meetingPieces]).map((p) => toBlock(p, lunch));
  return { lunch, dayStart, early, blocks, asks };
}

function sumByTicket(blocks: Block[]): TicketEstimate[] {
  const totals = blocks
    .filter((b) => !b.meeting)
    .reduce((acc, b) => acc.set(b.ticket, (acc.get(b.ticket) ?? 0) + b.hours), new Map<string, number>());
  return [...totals].filter(([, hours]) => hours > 0).map(([ticket, hours]) => ({ ticket, hours }));
}

export function estimateDays(events: WorkEventInput[], config: WorklogConfig): Map<string, TicketEstimate[]> {
  const boundary = config.dayBoundary ?? DEFAULT_DAY_BOUNDARY;
  const commits = events.map(toLocalEvent).filter((e) => e.isCommit);
  const days = [...byWorkDate(linkWipFollowUps(splitSquash(commits).work), boundary)];
  return new Map(
    days.map(([date, dayCommits], i) => {
      const plan = planBlocks(date, dayCommits, hoursFor(config, date, undefined), undefined, [], [], carriedWip(days[i - 1]?.[1]));
      return [date, sumByTicket(plan.blocks)];
    }),
  );
}
