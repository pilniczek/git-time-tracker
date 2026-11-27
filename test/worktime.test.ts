import { estimateDays, type WorkEventInput } from '../src/worktime';
import type { WorklogConfig } from '../src/config';

const CONFIG: WorklogConfig = { default: { start: '08:00', lunch: { start: '12:00', minutes: 30 } } };

function commit(date: string, time: string, message: string): WorkEventInput {
  return { type: 'COMMIT', timestamp: new Date(`${date}T${time}:00`), repoName: 'repo', message, branch: 'main' };
}

describe('estimateDays', () => {
  it('sums quarter-rounded blocks per ticket in first-appearance order', () => {
    const days = estimateDays(
      [
        commit('2026-10-26', '09:00', 'SST-1: a'),
        commit('2026-10-26', '13:00', 'SST-2: b'),
        commit('2026-10-26', '13:30', 'SST-1: c'),
      ],
      CONFIG,
    );
    expect(days.get('2026-10-26')).toEqual([
      { ticket: 'SST-1', hours: 1.5 },
      { ticket: 'SST-2', hours: 3.5 },
    ]);
  });

  it('keys night work by the work day it belongs to', () => {
    const days = estimateDays(
      [commit('2026-10-26', '23:00', 'SST-1: a'), commit('2026-10-27', '01:00', 'SST-1: b')],
      CONFIG,
    );
    expect([...days.keys()]).toEqual(['2026-10-26']);
  });

  it('ignores checkouts and squash commits', () => {
    const days = estimateDays(
      [
        commit('2026-10-26', '09:00', 'SST-1: a'),
        { type: 'CHECKOUT', timestamp: new Date('2026-10-26T09:30:00'), repoName: 'repo', toBranch: 'SST-9/x' },
        commit('2026-10-26', '10:00', 'TMP'),
        commit('2026-10-26', '10:30', 'SST-1: b'),
      ],
      CONFIG,
    );
    expect(days.get('2026-10-26')).toEqual([{ ticket: 'SST-1', hours: 2.5 }]);
  });
});
