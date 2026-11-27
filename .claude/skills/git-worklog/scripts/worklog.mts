import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Weekday, WorkHours, WorklogConfig } from '../../../../src/config.ts';
import {
  DEFAULT_DAY_BOUNDARY,
  WEEKDAYS,
  WIP,
  at,
  byWorkDate,
  carriedWip,
  clock,
  hoursFor,
  linkWipFollowUps,
  localDate,
  localTime,
  nextDate,
  parseRanges,
  planBlocks,
  splitSquash,
  toLocalEvent,
  workDate,
  type Block,
  type Interval,
  type LocalEvent,
  type WorkEventInput,
} from '../../../../src/worktime.ts';

export {
  at,
  hoursFor,
  linkWipFollowUps,
  onWorkDay,
  parseRanges,
  splitSquash,
  subtract,
  workDate,
  type LocalEvent,
} from '../../../../src/worktime.ts';

export type DayHours = WorkHours;
export type Config = WorklogConfig;

export interface Entry {
  date: string;
  start: string;
  sst: string;
  original: string;
  cs: string;
  hours: number;
}

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..');
const TRACKER_BIN = path.join(REPO_ROOT, 'dist/index.js');
const CONFIG_DIR =
  process.platform === 'win32'
    ? path.join(process.env.APPDATA ?? path.join(os.homedir(), 'AppData', 'Roaming'), 'git-time-tracker')
    : path.join(os.homedir(), '.config', 'git-time-tracker');
const CONFIG_FILE = path.join(CONFIG_DIR, 'config.json');
const MAX_BLOCK_HOURS = 4;
const MINUTE_MS = 60 * 1000;
const MEETING_ORIGINAL = 'Meeting';

function parseArgs(argv: string[]): Map<string, string> {
  const args = new Map<string, string>();
  for (let i = 0; i < argv.length; i += 2) {
    args.set(argv[i].replace(/^--/, ''), argv[i + 1]);
  }
  return args;
}

function requireArg(args: Map<string, string>, name: string): string {
  const value = args.get(name);
  if (!value) throw new Error(`--${name} is required`);
  return value;
}

function readTrackerConfig(): Record<string, unknown> {
  if (!existsSync(CONFIG_FILE)) throw new Error(`${CONFIG_FILE} missing - run git-time-tracker --init first`);
  return JSON.parse(readFileSync(CONFIG_FILE, 'utf8'));
}

function readConfig(): Config {
  const worklog = readTrackerConfig().worklog as Config | undefined;
  if (!worklog) {
    console.error(
      `config missing: no worklog section in ${CONFIG_FILE}\n` +
        'ask the user for their usual start time and lunch, then add them to that file:\n' +
        '"worklog": { "default": { "start": "08:00", "lunch": { "start": "12:00", "minutes": 30 } } }\n' +
        'or save them with: npm run worklog -- config --start 08:00 --lunch 12:00 --lunch-minutes 30',
    );
    process.exit(3);
  }
  return worklog;
}

export function dayOverride(args: Map<string, string>, config: Config, day: Weekday): Partial<DayHours> {
  const start = args.get('start');
  const lunchStart = args.get('lunch');
  const lunchMinutes = args.get('lunch-minutes');
  if (!start && !lunchStart && !lunchMinutes) throw new Error('--day needs --start, --lunch or --lunch-minutes');
  const base = config.default;
  const current = { ...base, ...config.days?.[day] };
  const lunchStartTime = lunchStart ?? current.lunch?.start;
  if ((lunchStart || lunchMinutes) && !lunchStartTime) throw new Error(`--day ${day} has no lunch start yet, add --lunch`);
  const lunch = lunchStartTime
    ? { start: lunchStartTime, minutes: Number(lunchMinutes ?? current.lunch?.minutes ?? 0) }
    : undefined;
  const merged = { start: start ?? current.start, lunch };
  const sameLunch = base && lunch?.start === base.lunch.start && lunch.minutes === base.lunch.minutes;
  return {
    ...(merged.start && merged.start !== base?.start ? { start: merged.start } : {}),
    ...(lunch && !sameLunch ? { lunch: lunch as DayHours['lunch'] } : {}),
  };
}

function configCommand(args: Map<string, string>): void {
  const day = args.get('day') as Weekday | undefined;
  if (day && !WEEKDAYS.includes(day)) throw new Error(`--day must be one of ${WEEKDAYS.join(', ')}`);
  const tracker = readTrackerConfig();
  const existing = tracker.worklog as Config | undefined;
  const boundary = args.get('day-boundary');
  const setsHours = ['start', 'lunch', 'lunch-minutes'].some((name) => args.has(name));
  if (!day && !setsHours && !boundary) throw new Error('nothing to set');
  const withBoundary: Config = { ...existing, ...(boundary ? { dayBoundary: boundary } : {}) };
  const worklog: Config = day
    ? { ...withBoundary, days: { ...existing?.days, [day]: dayOverride(args, existing ?? {}, day) } }
    : setsHours
      ? {
          ...withBoundary,
          default: {
            start: requireArg(args, 'start'),
            lunch: { start: requireArg(args, 'lunch'), minutes: Number(requireArg(args, 'lunch-minutes')) },
          },
        }
      : withBoundary;
  writeFileSync(CONFIG_FILE, `${JSON.stringify({ ...tracker, worklog }, null, 2)}\n`);
  console.log(`${CONFIG_FILE}\n${JSON.stringify(worklog)}`);
}

function readTracker(from: string, to: string): WorkEventInput[] {
  if (!existsSync(TRACKER_BIN)) throw new Error(`${TRACKER_BIN} missing - run npm run build in ${REPO_ROOT}`);
  const json = execFileSync('node', [TRACKER_BIN, '--from', from, '--to', to, '--format', 'json'], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  return JSON.parse(json);
}

function parseDated(value: string | undefined): Map<string, string[]> {
  return (value ?? '')
    .split(',')
    .filter(Boolean)
    .reduce((acc, item) => {
      const [date, rest] = item.trim().split('=');
      return acc.set(date, [...(acc.get(date) ?? []), rest]);
    }, new Map<string, string[]>());
}

function describeBlock(block: Block, date: string): string {
  const { start, hours } = block;
  const label = block.meeting ? 'n/a meeting' : `${block.ticket} | ${block.commits.length} commits`;
  const action = hours > MAX_BLOCK_HOURS ? ' | SPLIT' : hours === 0 ? ' | FOLD' : '';
  const header = `block ${clock(start, date)} | ${hours} h | ${label}${action}`;
  const lines = block.commits.map((e) => {
    const follow = e.followUp ? ` => ${localDate(e.followUp.at)} ${localTime(e.followUp.at)} ${e.followUp.detail}` : '';
    return `  ${clock(e.at, date)} ${e.repo} ${e.type} ${e.ticket}(${e.ticketSource}) ${e.detail}${follow}`;
  });
  return [header, ...lines].join('\n');
}

export function planDay(
  date: string,
  commits: LocalEvent[],
  config: DayHours,
  startOverride: string | undefined,
  meetings: Interval[],
  breaks: Interval[],
  wip: LocalEvent | undefined,
): string {
  const { lunch, early, blocks, asks } = planBlocks(date, commits, config, startOverride, meetings, breaks, wip);
  const first = commits[0].at;
  const startNote = startOverride ? `${startOverride} (user)` : early ? `${localTime(first)} (first commit)` : `${config.start} (config)`;
  const wipNote = wip ? ` | continues WIP ${localDate(wip.at)} ${localTime(wip.at)} ${wip.ticket}: ${wip.detail}` : '';
  const header =
    `### ${date} | start ${startNote} | lunch ${localTime(lunch.from)}-${localTime(lunch.to)} | ` +
    `ends ${clock(commits.at(-1)!.at, date)}${wipNote}`;
  return [header, ...blocks.map((b) => describeBlock(b, date)), ...asks].join('\n');
}

function sessionsCommand(args: Map<string, string>): void {
  const config = readConfig();
  const from = requireArg(args, 'from');
  const to = args.get('to') ?? from;
  const starts = parseDated(args.get('starts'));
  const meetings = parseDated(args.get('meetings'));
  const breaks = parseDated(args.get('breaks'));
  const lunches = parseDated(args.get('lunches'));
  const boundary = config.dayBoundary ?? DEFAULT_DAY_BOUNDARY;
  const inRange = (e: LocalEvent) => workDate(e.at, boundary) >= from && workDate(e.at, boundary) <= to;
  const events = readTracker(from, localDate(new Date())).map(toLocalEvent).filter((e) => e.isCommit);
  const { work, squash } = splitSquash(events);
  const days = [...byWorkDate(linkWipFollowUps(work).filter(inRange), boundary)];
  const plans = days.map(([date, commits], i) => {
    const wip = carriedWip(days[i - 1]?.[1]);
    const hours = hoursFor(config, date, lunches.get(date)?.[0]);
    return planDay(
      date,
      commits,
      hours,
      starts.get(date)?.[0],
      parseRanges(date, meetings.get(date) ?? [], boundary),
      parseRanges(date, breaks.get(date) ?? [], boundary),
      wip,
    );
  });
  const excluded = squash.filter(inRange).map((e) => `${localDate(e.at)} ${localTime(e.at)} ${e.repo} ${e.type} ${e.detail}`);
  console.log([`day boundary ${boundary}`, ...plans, `### excluded as squash/replay (${excluded.length})`, ...excluded].join('\n\n'));
}

function toMinutes(time: string): number {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
}

function isMeeting(e: Entry): boolean {
  return e.sst === 'n/a' && e.original.trim() === MEETING_ORIGINAL;
}

export function validate(entries: Entry[]): string[] {
  const problems = entries.flatMap((e, i) => {
    const where = `${e.date} ${e.start} ${e.sst}`;
    const start = toMinutes(e.start);
    const own = [
      e.hours > MAX_BLOCK_HOURS ? `${where}: ${e.hours} h exceeds ${MAX_BLOCK_HOURS} h` : '',
      e.hours <= 0 || (e.hours * 4) % 1 !== 0 ? `${where}: duration must be a positive multiple of 0.25` : '',
      start % 15 !== 0 ? `${where}: start must be on a quarter hour` : '',
      !e.original.trim() || !e.cs.trim() ? `${where}: needs both original and cs descriptions` : '',
    ];
    const previous = entries[i - 1];
    const overlaps =
      previous && at(previous.date, previous.start).getTime() + previous.hours * 60 * MINUTE_MS > at(e.date, e.start).getTime();
    const unordered =
      previous && (previous.date > e.date || (previous.date === e.date && previous.start > e.start));
    const repeats =
      !isMeeting(e) &&
      entries.slice(0, i).some((other) => other.cs.trim() === e.cs.trim());
    return [
      ...own,
      repeats ? `${where}: description repeats an earlier entry` : '',
      overlaps ? `${where}: overlaps previous entry` : '',
      unordered ? `${where}: entries not sorted by date and start` : '',
    ];
  });
  return problems.filter(Boolean);
}

export function splitAtMidnight(e: Entry): Entry[] {
  const firstHours = (24 * 60 - toMinutes(e.start)) / 60;
  if (e.hours <= firstHours) return [e];
  return [
    { ...e, hours: firstHours, cs: `${e.cs} (část 1)` },
    { ...e, date: nextDate(e.date), start: '00:00', hours: e.hours - firstHours, cs: `${e.cs} (část 2)` },
  ];
}

function cell(text: string): string {
  return text.replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ').trim();
}

function renderMarkdown(from: string, to: string, entries: Entry[], total: number): string {
  const rows = entries.map(
    (e) => `| ${e.date} | ${e.start} | ${e.sst} | ${cell(e.original)}<br><br>${cell(e.cs)} | ${e.hours} |`,
  );
  return [
    `# Worklog ${from} - ${to}`,
    '',
    '| date | time start | sst-id | description | duration (h) |',
    '| --- | --- | --- | --- | --- |',
    ...rows,
    '',
    `Total: ${total} h`,
    '',
  ].join('\n');
}

function renderCommand(args: Map<string, string>): void {
  const from = requireArg(args, 'from');
  const to = args.get('to') ?? from;
  const entries: Entry[] = JSON.parse(readFileSync(requireArg(args, 'entries'), 'utf8'));
  const problems = validate(entries);
  if (problems.length > 0) {
    console.error(problems.join('\n'));
    process.exit(1);
  }
  const rows = entries.flatMap(splitAtMidnight);
  const total = rows.reduce((sum, e) => sum + e.hours, 0);
  const reports = path.join(REPO_ROOT, 'reports');
  mkdirSync(reports, { recursive: true });
  const name = from === to ? `worklog-${from}.md` : `worklog-${from}_${to}.md`;
  const file = path.join(reports, name);
  writeFileSync(file, renderMarkdown(from, to, rows, total));
  console.log(`${file}\n${rows.length} rows, total ${total} h`);
}

function main(argv: string[]): void {
  const [command, ...rest] = argv;
  const commands: Record<string, (args: Map<string, string>) => void> = {
    config: configCommand,
    sessions: sessionsCommand,
    render: renderCommand,
  };
  const run = commands[command];
  if (!run) {
    console.error(
      'usage: worklog.mts config [--day mon..sun] [--start HH:MM] [--lunch HH:MM] [--lunch-minutes N] [--day-boundary HH:MM]\n' +
        '       worklog.mts sessions --from D [--to D] [--starts D=HH:MM,...] [--lunches D=HH:MM/N,...] [--meetings D=HH:MM-HH:MM,...] [--breaks D=HH:MM-HH:MM,...]\n' +
        '       worklog.mts render --from D [--to D] --entries file.json',
    );
    process.exit(2);
  }
  run(parseArgs(rest));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
