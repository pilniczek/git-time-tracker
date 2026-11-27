import type { DateRange, WorklogConfig } from './config';
import { isCommitType } from './events';
import {
  COLUMNS,
  EMPTY_NOTICE,
  buildDocument,
  copyText,
  dayHeading,
  groupByDay,
  summarizeRange,
  toTimelineRow,
  type DayGroup,
} from './formatter';
import type { TimelineEntry } from './timeline';
import { DEFAULT_DAY_BOUNDARY, estimateDays, workDate, type TicketEstimate } from './worktime';

const HTML_ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

function esc(text: string): string {
  return text.replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]);
}

function rowId(entry: TimelineEntry): string {
  return `${entry.timestamp.toISOString()}|${entry.repoPath}|${entry.type}|${entry.hash}`;
}

function renderRow(entry: TimelineEntry): string {
  const row = toTimelineRow(entry);
  const copy = isCommitType(entry.type)
    ? `<button type="button" class="copy" data-copy="${esc(`${row.repo}: ${copyText(entry.message ?? '')}`)}">Copy</button> `
    : '';
  return [
    `<tr data-id="${esc(rowId(entry))}">`,
    `<td><input type="checkbox" class="tick" aria-label="${esc(`${row.time} ${row.repo} ${row.detail}`)}"></td>`,
    `<td class="num">${esc(row.time)}</td>`,
    `<td>${esc(row.repo)}</td>`,
    `<td class="type type-${row.type.toLowerCase()}">${esc(row.label)}</td>`,
    `<td class="detail">${copy}${esc(row.detail)}</td>`,
    '</tr>',
  ].join('');
}

const NO_ESTIMATE = 'none?';

function renderEstimates(estimates: TicketEstimate[]): string {
  const items = estimates.length
    ? estimates.map((e) => `<li>${esc(e.ticket)} - ${e.hours} h</li>`)
    : [`<li>${NO_ESTIMATE}</li>`];
  return ['<aside class="estimates">', '<ul>', ...items, '</ul>', '</aside>'].join('\n');
}

function renderDay(group: DayGroup, estimates: TicketEstimate[] | undefined): string {
  const heading = `<h2>${esc(dayHeading(group.date))}</h2>`;
  if (group.entries.length === 0) {
    return [`<section>`, heading, `<p class="empty">${EMPTY_NOTICE}</p>`, '</section>'].join('\n');
  }
  const head = ['Done', ...COLUMNS].map((c) => `<th>${c}</th>`).join('');
  return [
    '<section>',
    heading,
    '<div class="day">',
    estimates ? renderEstimates(estimates) : '',
    '<div class="wrap"><table>',
    `<thead><tr>${head}</tr></thead>`,
    '<tbody>',
    ...group.entries.map(renderRow),
    '</tbody>',
    '</table></div>',
    '</div>',
    '</section>',
  ]
    .filter(Boolean)
    .join('\n');
}

export function formatHtml(entries: TimelineEntry[], range: DateRange, worklog?: WorklogConfig): string {
  const boundary = worklog?.dayBoundary ?? DEFAULT_DAY_BOUNDARY;
  const groups = worklog
    ? groupByDay(entries, range, (entry) => workDate(entry.timestamp, boundary))
    : groupByDay(entries, range);
  const estimates = worklog ? estimateDays(entries, worklog) : undefined;
  const title = buildDocument(entries, range).title;
  const days = groups
    .map((group) => renderDay(group, estimates && (estimates.get(group.date) ?? [])))
    .join('\n<hr>\n');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>${STYLE}</style>
</head>
<body>
<main>
<h1>${esc(title)}</h1>
<div class="bar">
<span class="progress" id="progress"></span>
<div class="meter"><div id="meter"></div></div>
<label class="toggle"><input type="checkbox" id="hideDone"> Hide done</label>
<span class="saveinfo" id="saveInfo" role="status"></span>
</div>
${days}
<p class="total">${esc(summarizeRange(entries, range))}</p>
</main>
<script type="application/json" id="saved-state">{"ticks":{},"savedAt":0}</script>
<script>${SCRIPT}</script>
</body>
</html>
`;
}

const STYLE = `
:root {
  --bg: #ffffff; --fg: #1b1f24; --muted: #5b636e; --line: #d8dde3; --head: #f3f5f7;
  --ok: #1a7f37; --warn: #9a6700; --info: #0969da; --merge: #8250df; --done-bg: #eef7f0;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #0f1419; --fg: #e6edf3; --muted: #8b949e; --line: #30363d; --head: #161b22;
    --ok: #3fb950; --warn: #d29922; --info: #58a6ff; --merge: #bc8cff; --done-bg: #12261b;
  }
}
* { box-sizing: border-box; }
body { margin: 0; padding: 24px 16px; background: var(--bg); color: var(--fg); font: 14px/1.45 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
main { max-width: 1100px; margin: 0 auto; }
h1 { font-size: 20px; margin: 0 0 12px; }
h2 { font-size: 16px; margin: 0 0 8px; }
hr { border: 0; border-top: 1px solid var(--line); margin: 24px 0; }
.bar { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; margin-bottom: 16px; }
.progress { font-weight: 600; }
.meter { flex: 1 1 160px; height: 8px; background: var(--line); border-radius: 4px; overflow: hidden; }
.meter > div { height: 100%; width: 0; background: var(--ok); transition: width .2s; }
button, label.toggle { font: inherit; color: inherit; background: var(--head); border: 1px solid var(--line); border-radius: 6px; padding: 4px 10px; cursor: pointer; }
.wrap { overflow-x: auto; border: 1px solid var(--line); border-radius: 8px; }
table { border-collapse: collapse; width: 100%; }
th, td { padding: 6px 10px; border-bottom: 1px solid var(--line); text-align: left; white-space: nowrap; vertical-align: top; }
th { background: var(--head); font-weight: 600; }
td.num { font-variant-numeric: tabular-nums; }
td.detail { white-space: normal; }
.type { font-weight: 600; }
.type-commit, .type-commit_initial { color: var(--ok); }
.type-commit_amend { color: var(--warn); }
.type-commit_merge, .type-merge { color: var(--merge); }
.type-checkout, .type-checkout_detached, .type-rebase { color: var(--info); }
tr.done td { background: var(--done-bg); }
tr.done td.detail { color: var(--muted); }
body.hide-done tr.done { display: none; }
input[type="checkbox"] { width: 16px; height: 16px; cursor: pointer; accent-color: var(--ok); }
button.copy { margin-left: 8px; padding: 0 6px; font-size: 12px; line-height: 20px; }
.day { display: flex; align-items: flex-start; gap: 16px; }
.day > .wrap { flex: 1 1 auto; min-width: 0; }
.estimates { position: sticky; top: 8px; flex: 0 0 auto; padding: 8px 12px; border: 1px solid var(--line); border-radius: 8px; background: var(--head); white-space: nowrap; }
.estimates ul { margin: 0; padding-left: 18px; }
@media (max-width: 720px) {
  .day { flex-direction: column; align-items: stretch; }
  .estimates { position: static; }
}
.empty, .total { color: var(--muted); }
.saveinfo { color: var(--muted); }
.saveinfo.dirty { color: var(--warn); font-weight: 600; }
`;

const SCRIPT = `
const PAGE_TEMPLATE = document.documentElement.cloneNode(true);
const FILE_NAME = decodeURIComponent(location.pathname.split('/').pop() || 'git-time-tracker.html');
const HANDLE_DB = 'git-time-tracker-report:' + location.pathname;
const COPIED_RESET_MS = 1500;
const CAN_WRITE = 'showSaveFilePicker' in window;

const parseJson = (text) => {
  try {
    return JSON.parse(text ?? 'null');
  } catch {
    return null;
  }
};

const embedded = parseJson(document.getElementById('saved-state')?.textContent);
const state = { ...(embedded?.ticks ?? {}) };
let fileSavedAt = embedded?.savedAt ?? 0;
let changedAt = fileSavedAt;

window.addEventListener('beforeunload', (event) => {
  if (changedAt > fileSavedAt) event.preventDefault();
});

const pad = (n) => String(n).padStart(2, '0');
const formatTime = (ms) => {
  const d = new Date(ms);
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
};

const updateSaveInfo = (message) => {
  const info = document.getElementById('saveInfo');
  const dirty = changedAt > fileSavedAt;
  info.classList.toggle('dirty', dirty || !!message || !CAN_WRITE);
  if (!CAN_WRITE) {
    info.textContent = 'Read-only in this browser - open in Chrome or Edge to tick';
    return;
  }
  const last = 'Last update: ' + (fileSavedAt ? formatTime(fileSavedAt) : 'never');
  info.textContent = message ?? (dirty ? last + ' - unsaved changes' : last);
};

const serialize = (savedAt) => {
  const page = PAGE_TEMPLATE.cloneNode(true);
  page.querySelector('#saved-state').textContent = JSON.stringify({ ticks: state, savedAt }).replace(/</g, '\\\\u003c');
  return '<!doctype html>\\n' + page.outerHTML + '\\n';
};

const handleStore = (mode, action) =>
  new Promise((resolve, reject) => {
    const open = indexedDB.open(HANDLE_DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore('handles');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      try {
        const tx = open.result.transaction('handles', mode);
        const request = action(tx.objectStore('handles'));
        tx.oncomplete = () => resolve(request?.result);
        tx.onerror = () => reject(tx.error);
      } catch (error) {
        reject(error);
      }
    };
  });

const getHandle = () => handleStore('readonly', (s) => s.get('file')).catch(() => undefined);
const putHandle = (handle) => handleStore('readwrite', (s) => s.put(handle, 'file')).catch(() => undefined);

let fileHandle;
let pickerDeclined = false;

const resolveHandle = async () => {
  if (fileHandle) return fileHandle;
  const stored = await getHandle();
  if ((await stored?.requestPermission?.({ mode: 'readwrite' })) === 'granted') {
    fileHandle = stored;
    return fileHandle;
  }
  if (pickerDeclined) return undefined;
  try {
    fileHandle = await window.showSaveFilePicker({
      suggestedName: FILE_NAME,
      types: [{ description: 'HTML page', accept: { 'text/html': ['.html'] } }],
    });
  } catch (error) {
    if (error?.name === 'AbortError') pickerDeclined = true;
    throw error;
  }
  await putHandle(fileHandle);
  return fileHandle;
};

const saveToFile = async () => {
  const savedAt = Math.max(changedAt, Date.now());
  try {
    const handle = await resolveHandle();
    if (!handle) {
      updateSaveInfo('Not linked to the file - reload the page and pick this file to save ticks');
      return;
    }
    const writable = await handle.createWritable();
    await writable.write(serialize(savedAt));
    await writable.close();
    fileSavedAt = savedAt;
    changedAt = savedAt;
    updateSaveInfo();
  } catch (error) {
    fileHandle = undefined;
    updateSaveInfo(error?.name === 'AbortError' ? undefined : 'Save failed: ' + (error?.message ?? error));
  }
};

let saveQueue = Promise.resolve();
const persist = () => {
  saveQueue = saveQueue.then(saveToFile);
};

const rows = [...document.querySelectorAll('tr[data-id]')];

const updateProgress = () => {
  const done = rows.filter((tr) => state[tr.dataset.id]).length;
  document.getElementById('progress').textContent = done + ' / ' + rows.length + ' done';
  document.getElementById('meter').style.width = (rows.length ? (done / rows.length) * 100 : 0) + '%';
};

rows.forEach((tr) => {
  const box = tr.querySelector('input.tick');
  box.checked = !!state[tr.dataset.id];
  box.disabled = !CAN_WRITE;
  tr.classList.toggle('done', box.checked);
  box.addEventListener('change', () => {
    if (box.checked) state[tr.dataset.id] = true;
    else delete state[tr.dataset.id];
    tr.classList.toggle('done', box.checked);
    changedAt = Date.now();
    updateSaveInfo();
    updateProgress();
    persist();
  });
});

const copyText = async (text) => {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    document.body.append(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  }
};

document.querySelectorAll('button.copy').forEach((button) => {
  button.addEventListener('click', async () => {
    button.textContent = (await copyText(button.dataset.copy)) ? 'Copied' : 'Copy failed';
    setTimeout(() => {
      button.textContent = 'Copy';
    }, COPIED_RESET_MS);
  });
});

const hideDone = document.getElementById('hideDone');
hideDone.addEventListener('change', () => document.body.classList.toggle('hide-done', hideDone.checked));

updateProgress();
updateSaveInfo();
`;
