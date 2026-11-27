import type { DateRange, WorklogConfig } from '../src/config';
import type { NormalizedEvent } from '../src/events';
import { formatHtml } from '../src/html';

const WORKLOG: WorklogConfig = { default: { start: '08:00', lunch: { start: '12:00', minutes: 30 } } };
const TWO_DAYS: DateRange = { from: '2026-10-26', to: '2026-10-27' };

function event(local: string, overrides: Partial<NormalizedEvent> = {}): NormalizedEvent {
  return {
    type: 'COMMIT',
    timestamp: new Date(local),
    repoName: 'repo',
    repoPath: '/projects/repo',
    hash: `h${local}`,
    message: 'SST-1: a',
    ...overrides,
  };
}

function sections(html: string): string[] {
  return [...html.matchAll(/<section[\s\S]*?<\/section>/g)].map((m) => m[0]);
}

describe('formatHtml', () => {
  it('renders one table per day separated by <hr>', () => {
    const html = formatHtml([event('2026-10-26T09:00:00'), event('2026-10-27T09:00:00')], TWO_DAYS, WORKLOG);
    expect(sections(html)).toHaveLength(2);
    expect(html.match(/<table/g)).toHaveLength(2);
    expect(html.match(/<hr>/g)).toHaveLength(1);
  });

  it('lists the estimate per ticket under the day table', () => {
    const html = formatHtml(
      [
        event('2026-10-26T09:00:00'),
        event('2026-10-26T13:00:00', { message: '✨ SST-2: b' }),
        event('2026-10-26T13:30:00', { message: 'SST-1: c' }),
      ],
      { from: '2026-10-26', to: '2026-10-26' },
      WORKLOG,
    );
    const [day] = sections(html);
    expect(day).toMatch(
      /<aside class="estimates">\s*<ul>\s*<li>SST-1 - 1.5 h<\/li>\s*<li>SST-2 - 3.5 h<\/li>\s*<\/ul>\s*<\/aside>\s*<div class="wrap"><table>/,
    );
  });

  it('renders tables without estimates when the config has no worklog section', () => {
    const html = formatHtml([event('2026-10-26T09:00:00')], TWO_DAYS);
    expect(html).toContain('<table');
    expect(html).not.toContain('class="estimates"');
  });

  it('shows a day with only checkouts with a "none?" estimate', () => {
    const html = formatHtml(
      [event('2026-10-26T09:00:00', { type: 'CHECKOUT', toBranch: 'feature/x', message: undefined })],
      { from: '2026-10-26', to: '2026-10-26' },
      WORKLOG,
    );
    expect(html).toContain('feature/x');
    expect(html).toMatch(/<aside class="estimates">\s*<ul>\s*<li>none\?<\/li>\s*<\/ul>/);
  });

  it('keeps night work in the table of the work day it belongs to', () => {
    const html = formatHtml(
      [event('2026-10-26T23:00:00'), event('2026-10-27T01:00:00', { message: 'SST-1: night' })],
      TWO_DAYS,
      WORKLOG,
    );
    const [monday, tuesday] = sections(html);
    expect(monday).toContain('SST-1: night');
    expect(tuesday).not.toContain('SST-1: night');
  });

  it('puts a checkbox on every row and a copy button only on commit rows', () => {
    const html = formatHtml(
      [
        event('2026-10-26T09:00:00', { message: '👷 SST-10975: switch client and qa' }),
        event('2026-10-26T09:30:00', { type: 'CHECKOUT', toBranch: 'main', message: undefined }),
      ],
      { from: '2026-10-26', to: '2026-10-26' },
      WORKLOG,
    );
    expect(html.match(/<input type="checkbox" class="tick"/g)).toHaveLength(2);
    expect(html.match(/<button type="button" class="copy"/g)).toHaveLength(1);
    expect(html).toContain('<td class="detail"><button type="button" class="copy" data-copy="repo: switch client and qa">Copy</button> ');
  });

  it('escapes commit text in cells and attributes', () => {
    const html = formatHtml(
      [event('2026-10-26T09:00:00', { message: 'SST-1: <script>alert("x")</script> & co' })],
      { from: '2026-10-26', to: '2026-10-26' },
      WORKLOG,
    );
    expect(html).not.toContain('<script>alert');
    expect(html).toContain('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; co');
  });

  it('shows "No events." for an empty day without a list', () => {
    const html = formatHtml([], { from: '2026-10-26', to: '2026-10-26' }, WORKLOG);
    expect(html).toContain('No events.');
    expect(html).not.toContain('<table');
  });
});
