const test = require('node:test');
const assert = require('node:assert');
const core = require('./core.js');

test('formatTime formats milliseconds as mm:ss', () => {
  assert.strictEqual(core.formatTime(0), '00:00');
  assert.strictEqual(core.formatTime(23000), '00:23');
  assert.strictEqual(core.formatTime(83000), '01:23');
  assert.strictEqual(core.formatTime(765000), '12:45');
});

const { JSDOM } = require('jsdom');

const CAPTIONS_HTML = `
<div role="region" aria-label="Captions">
  <div class="row">
    <div class="header">
      <img src="https://lh3.googleusercontent.com/a/x">
      <div><span>Oleksii Kuzmenko</span></div>
    </div>
    <div class="text">шли в рамках одного конекшену</div>
  </div>
  <div class="row">
    <div class="header">
      <img src="https://lh3.googleusercontent.com/a/y">
      <div><span>Viktor Morshch</span></div>
    </div>
    <div class="text">угу</div>
  </div>
  <div class="service"><button aria-label="Jump to bottom">x</button></div>
</div>`;

function buildDoc(html) {
  const dom = new JSDOM(html);
  return dom.window.document;
}

test('findCaptionsContainer finds region by aria-label', () => {
  const doc = buildDoc(CAPTIONS_HTML);
  const container = core.findCaptionsContainer(doc);
  assert.ok(container);
  assert.strictEqual(container.getAttribute('aria-label'), 'Captions');
});

test('findCaptionsContainer falls back to structure when label is localized', () => {
  const doc = buildDoc(CAPTIONS_HTML.replace('aria-label="Captions"', 'aria-label="Субтитри"'));
  const container = core.findCaptionsContainer(doc);
  assert.ok(container);
});

const IN_CALL_HTML = `
<div role="region" aria-label="In call">
  <div class="tile">
    <div class="header"><img src="https://x/a"><div><span>Bohdan</span></div></div>
    <div class="text">You can't unmute someone else</div>
  </div>
</div>`;

test('pickContainer switches from a fallback region to Captions once it appears', () => {
  const doc = buildDoc(IN_CALL_HTML);
  const early = core.pickContainer(doc, null);
  assert.strictEqual(early.getAttribute('aria-label'), 'In call');

  const holder = doc.createElement('div');
  holder.innerHTML = CAPTIONS_HTML;
  doc.body.appendChild(holder);
  const later = core.pickContainer(doc, early);
  assert.strictEqual(later.getAttribute('aria-label'), 'Captions');
});

test('pickContainer keeps the current container while nothing better exists', () => {
  const doc = buildDoc(IN_CALL_HTML);
  const early = core.pickContainer(doc, null);
  assert.strictEqual(core.pickContainer(doc, early), early);
});

test('pickContainer drops a container that left the document', () => {
  const doc = buildDoc(CAPTIONS_HTML);
  const container = core.pickContainer(doc, null);
  container.remove();
  assert.strictEqual(core.pickContainer(doc, container), null);
});

const HOUR = 3600 * 1000;
const sampleSession = () => ({
  meetId: 'abc-defg-hij',
  title: 'Daily',
  startedAt: 1000,
  t0: 1000,
  nextId: 3,
  records: [
    { id: 1, speaker: 'A', text: 'x', t: 0 },
    { id: 2, speaker: 'B', text: 'y', t: 30 * 60 * 1000 },
  ],
});

test('lastActivityAt is t0 plus the last record offset', () => {
  assert.strictEqual(core.lastActivityAt(sampleSession()), 1000 + 30 * 60 * 1000);
});

test('lastActivityAt falls back to startedAt for an empty session', () => {
  const session = { ...sampleSession(), records: [] };
  assert.strictEqual(core.lastActivityAt(session), 1000);
});

test('isSessionStale is true only after the gap has passed', () => {
  const session = sampleSession();
  const last = core.lastActivityAt(session);
  assert.strictEqual(core.isSessionStale(session, last + HOUR, 2 * HOUR), false);
  assert.strictEqual(core.isSessionStale(session, last + 3 * HOUR, 2 * HOUR), true);
});

test('an empty session is never stale', () => {
  const session = { ...sampleSession(), records: [] };
  assert.strictEqual(core.isSessionStale(session, 1000 + 100 * HOUR, 2 * HOUR), false);
});

test('archivedSession gets a unique key and keeps the content', () => {
  const session = sampleSession();
  const archived = core.archivedSession(session);
  assert.strictEqual(archived.meetId, 'abc-defg-hij@1000');
  assert.strictEqual(archived.title, 'Daily');
  assert.deepStrictEqual(archived.records, session.records);
  assert.strictEqual(session.meetId, 'abc-defg-hij');
});

test('freshSession starts empty at the given time', () => {
  const fresh = core.freshSession('abc-defg-hij', 5000);
  assert.deepStrictEqual(fresh, {
    meetId: 'abc-defg-hij',
    title: 'abc-defg-hij',
    startedAt: 5000,
    t0: 5000,
    nextId: 1,
    records: [],
  });
});

test('parseRow extracts speaker and text', () => {
  const doc = buildDoc(CAPTIONS_HTML);
  const container = core.findCaptionsContainer(doc);
  const firstRow = container.children[0];
  const parsed = core.parseRow(firstRow);
  assert.deepStrictEqual(parsed, {
    speaker: 'Oleksii Kuzmenko',
    text: 'шли в рамках одного конекшену',
  });
});

test('parseRow returns null for a row without avatar', () => {
  const doc = buildDoc(CAPTIONS_HTML);
  const container = core.findCaptionsContainer(doc);
  const serviceRow = container.querySelector('.service');
  assert.strictEqual(core.parseRow(serviceRow), null);
});

test('getCaptionRows returns only valid caption rows', () => {
  const doc = buildDoc(CAPTIONS_HTML);
  const container = core.findCaptionsContainer(doc);
  const rows = core.getCaptionRows(container);
  assert.strictEqual(rows.length, 2);
});

test('buildTranscript renders header and lines', () => {
  const records = [
    { id: 1, speaker: 'Oleksii Kuzmenko', text: 'hello', t: 0 },
    { id: 2, speaker: 'Viktor Morshch', text: 'world', t: 23000 },
  ];
  const meta = {
    date: '2026-06-01 14:32',
    participants: ['Oleksii Kuzmenko', 'Viktor Morshch'],
  };
  const out = core.buildTranscript(records, meta);
  assert.ok(out.includes('# Meet transcript — 2026-06-01 14:32'));
  assert.ok(out.includes('# Participants: Oleksii Kuzmenko, Viktor Morshch'));
  assert.ok(out.includes('[00:00] Oleksii Kuzmenko: hello'));
  assert.ok(out.includes('[00:23] Viktor Morshch: world'));
});

test('buildDownload builds a timestamped filename and transcript content', () => {
  const records = [
    { id: 1, speaker: 'Oleksii Kuzmenko', text: 'hello', t: 0 },
    { id: 2, speaker: 'Viktor Morshch', text: 'world', t: 23000 },
  ];
  const now = new Date(2026, 5, 1, 14, 32);
  const result = core.buildDownload(records, now);
  assert.strictEqual(result.filename, 'meet-transcript-2026-06-01-14-32.txt');
  assert.ok(result.content.includes('# Meet transcript — 2026-06-01 14:32'));
  assert.ok(result.content.includes('[00:00] Oleksii Kuzmenko: hello'));
});

test('parseMeetId extracts the meeting code from a Meet URL', () => {
  assert.strictEqual(core.parseMeetId('https://meet.google.com/abc-defg-hij'), 'abc-defg-hij');
  assert.strictEqual(core.parseMeetId('https://meet.google.com/abc-defg-hij?authuser=0'), 'abc-defg-hij');
});

test('parseMeetId accepts the /meet/<code> path', () => {
  assert.strictEqual(core.parseMeetId('https://meet.google.com/meet/pwt-apfo-gwj'), 'pwt-apfo-gwj');
  assert.strictEqual(core.parseMeetId('https://meet.google.com/meet/pwt-apfo-gwj?authuser=0'), 'pwt-apfo-gwj');
});

test('parseMeetId returns null outside a meeting', () => {
  assert.strictEqual(core.parseMeetId('https://meet.google.com/'), null);
  assert.strictEqual(core.parseMeetId('https://meet.google.com/landing'), null);
  assert.strictEqual(core.parseMeetId('https://meet.google.com/lookup/abc'), null);
  assert.strictEqual(core.parseMeetId('https://meet.google.com/meet/landing'), null);
  assert.strictEqual(core.parseMeetId('https://meet.google.com/meet'), null);
  assert.strictEqual(core.parseMeetId('not a url'), null);
});

test('parseMeetTitle strips the Google Meet suffix', () => {
  assert.strictEqual(core.parseMeetTitle('Weekly sync - Google Meet', 'abc-defg-hij'), 'Weekly sync');
});

test('parseMeetTitle falls back to the meet id when there is no real title', () => {
  assert.strictEqual(core.parseMeetTitle('Meet - abc-defg-hij', 'abc-defg-hij'), 'abc-defg-hij');
  assert.strictEqual(core.parseMeetTitle('Meet', 'abc-defg-hij'), 'abc-defg-hij');
  assert.strictEqual(core.parseMeetTitle('', 'abc-defg-hij'), 'abc-defg-hij');
});

test('formatSessionDate renders a short day and time', () => {
  const startedAt = new Date(2026, 7, 10, 14, 32).getTime();
  assert.strictEqual(core.formatSessionDate(startedAt), '10 Aug, 14:32');
});

test('sanitizeDownloadPath accepts and normalises a relative path', () => {
  assert.deepStrictEqual(core.sanitizeDownloadPath('  meets/2026/  '), {
    ok: true,
    value: 'meets/2026',
    error: '',
  });
  assert.strictEqual(core.sanitizeDownloadPath('meets//2026/').value, 'meets/2026');
  assert.strictEqual(core.sanitizeDownloadPath('meets\\2026').value, 'meets/2026');
});

test('sanitizeDownloadPath treats empty input as ask-every-time', () => {
  assert.deepStrictEqual(core.sanitizeDownloadPath(''), { ok: true, value: '', error: '' });
  assert.deepStrictEqual(core.sanitizeDownloadPath('   '), { ok: true, value: '', error: '' });
  assert.deepStrictEqual(core.sanitizeDownloadPath(null), { ok: true, value: '', error: '' });
});

test('sanitizeDownloadPath rejects escapes and illegal characters', () => {
  assert.strictEqual(core.sanitizeDownloadPath('~/meets').ok, false);
  assert.strictEqual(core.sanitizeDownloadPath('C:\\meets').ok, false);
  assert.strictEqual(core.sanitizeDownloadPath('/meets//2026').ok, false);
  assert.ok(core.sanitizeDownloadPath('/meets//2026').error.length > 0);
  assert.strictEqual(core.sanitizeDownloadPath('\\meets').ok, false);
  assert.strictEqual(core.sanitizeDownloadPath('../meets').ok, false);
  assert.strictEqual(core.sanitizeDownloadPath('meets/../..').ok, false);
  assert.strictEqual(core.sanitizeDownloadPath('meets/./2026').ok, false);
  assert.strictEqual(core.sanitizeDownloadPath('meets/a?b').ok, false);
  assert.ok(core.sanitizeDownloadPath('../meets').error.length > 0);
});

test('resolveDownloadTarget prefixes the path and skips the save dialog', () => {
  assert.deepStrictEqual(core.resolveDownloadTarget('meets/2026', 'a.txt'), {
    filename: 'meets/2026/a.txt',
    saveAs: false,
  });
});

test('resolveDownloadTarget asks where to save when no path is configured', () => {
  assert.deepStrictEqual(core.resolveDownloadTarget('', 'a.txt'), {
    filename: 'a.txt',
    saveAs: true,
  });
  assert.deepStrictEqual(core.resolveDownloadTarget('../escape', 'a.txt'), {
    filename: 'a.txt',
    saveAs: true,
  });
});

function makeSession(meetId, startedAt, records) {
  return { meetId, title: meetId, startedAt, t0: startedAt, nextId: 1, records: records || [] };
}

test('sortSessions puts the newest session first', () => {
  const sessions = [makeSession('a', 100), makeSession('b', 300), makeSession('c', 200)];
  const sorted = core.sortSessions(sessions);
  assert.deepStrictEqual(sorted.map((s) => s.meetId), ['b', 'c', 'a']);
  assert.deepStrictEqual(sessions.map((s) => s.meetId), ['a', 'b', 'c']);
});

test('pruneSessions keeps the newest ones up to the limit', () => {
  const sessions = [makeSession('a', 100), makeSession('b', 300), makeSession('c', 200)];
  const result = core.pruneSessions(sessions, 2);
  assert.deepStrictEqual(result.keep.map((s) => s.meetId), ['b', 'c']);
  assert.deepStrictEqual(result.drop.map((s) => s.meetId), ['a']);
});

test('pruneSessions drops nothing at or below the limit', () => {
  const sessions = [makeSession('a', 100), makeSession('b', 300)];
  assert.deepStrictEqual(core.pruneSessions(sessions, 2).drop, []);
  assert.deepStrictEqual(core.pruneSessions(sessions, 5).drop, []);
});

test('migrateLegacyTranscript converts a populated legacy value', () => {
  const legacy = { t0: 1000, records: [{ id: 4, speaker: 'A', text: 'x', t: 0 }] };
  const migrated = core.migrateLegacyTranscript(legacy, 9999);
  assert.strictEqual(migrated.meetId, 'legacy');
  assert.strictEqual(migrated.title, 'Previous recording');
  assert.strictEqual(migrated.startedAt, 1000);
  assert.strictEqual(migrated.t0, 1000);
  assert.strictEqual(migrated.nextId, 5);
  assert.strictEqual(migrated.records.length, 1);
});

test('migrateLegacyTranscript returns null for empty or absent values', () => {
  assert.strictEqual(core.migrateLegacyTranscript(undefined, 1), null);
  assert.strictEqual(core.migrateLegacyTranscript({ t0: 1, records: [] }, 1), null);
});

test('migrateLegacyTranscript falls back to now when t0 is missing', () => {
  const legacy = { records: [{ id: 1, speaker: 'A', text: 'x', t: 0 }] };
  const migrated = core.migrateLegacyTranscript(legacy, 9999);
  assert.strictEqual(migrated.startedAt, 9999);
  assert.strictEqual(migrated.t0, 9999);
});

// Trimmed from the Meet toolbar DOM (2026-09 redesign): the captions toggle is
// buried in display:contents wrappers inside its own grid cell.
const TOOLBAR_HTML = `
<div class="j7Qpp">
  <div class="share"><span><button><i>computer_arrow_up</i></button></span></div>
  <div class="captions-cell">
    <div tooltip-id="ucc-8" style="display: contents;">
      <div style="display: contents;">
        <span data-is-tooltip-wrapper="true"><button aria-label="Turn off captions"><i>closed_caption</i></button></span>
      </div>
    </div>
  </div>
  <div class="hand"><span><button><i>back_hand</i></button></span></div>
  <div class="leave"><span><button aria-label="Leave call"><i>call_end</i></button></span></div>
</div>`;

test('findToolbarSlot returns the captions toggle and its toolbar cell', () => {
  const doc = buildDoc(TOOLBAR_HTML);
  const slot = core.findToolbarSlot(doc);
  assert.ok(slot);
  assert.strictEqual(slot.toggle.getAttribute('aria-label'), 'Turn off captions');
  assert.strictEqual(slot.cell.className, 'captions-cell');
});

test('findToolbarSlot finds the translate_cc toggle of the new Meet toolbar', () => {
  const doc = buildDoc(TOOLBAR_HTML.replace('closed_caption', 'translate_cc'));
  const slot = core.findToolbarSlot(doc);
  assert.ok(slot);
  assert.strictEqual(slot.cell.className, 'captions-cell');
});

test('findToolbarSlot returns null without the captions toggle', () => {
  const doc = buildDoc(TOOLBAR_HTML.replace('closed_caption', 'closed_caption_off'));
  assert.strictEqual(core.findToolbarSlot(doc), null);
});

test('findToolbarSlot returns null when the toggle is outside the call toolbar', () => {
  const doc = buildDoc(TOOLBAR_HTML.replace('call_end', 'more_vert'));
  assert.strictEqual(core.findToolbarSlot(doc), null);
});
