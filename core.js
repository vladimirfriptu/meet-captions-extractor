(function (root) {
  function formatTime(ms) {
    const totalSeconds = Math.floor(ms / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    const mm = String(minutes).padStart(2, '0');
    const ss = String(seconds).padStart(2, '0');
    return `${mm}:${ss}`;
  }

  function parseRow(row) {
    const avatar = row.querySelector('img');
    if (!avatar) return null;
    const children = Array.from(row.children);
    const headerEl = children.find((c) => c.contains(avatar));
    const textEl = children.find((c) => !c.contains(avatar));
    const speakerEl = headerEl ? headerEl.querySelector('span') : null;
    const speaker = speakerEl ? speakerEl.textContent.trim() : '';
    const text = textEl ? textEl.textContent.trim() : '';
    if (!speaker || !text) return null;
    return { speaker, text };
  }

  function getCaptionRows(container) {
    return Array.from(container.children).filter((child) => parseRow(child) !== null);
  }

  function findCaptionsContainer(rootDoc) {
    const byLabel = rootDoc.querySelector('[aria-label="Captions"]');
    if (byLabel) return byLabel;
    const regions = rootDoc.querySelectorAll('[role="region"]');
    for (const region of regions) {
      if (getCaptionRows(region).length > 0) return region;
    }
    return null;
  }

  // The structural fallback in findCaptionsContainer can match an unrelated
  // region (e.g. "In call") before captions are switched on. Re-resolving on
  // every call lets the real Captions region replace it once it exists.
  function pickContainer(rootDoc, current) {
    const found = findCaptionsContainer(rootDoc);
    if (found) return found;
    if (current && rootDoc.contains(current)) return current;
    return null;
  }

  // Material symbol glyph names are language-independent, unlike aria-labels.
  function findButtonByGlyph(rootDoc, glyphs) {
    const wanted = Array.isArray(glyphs) ? glyphs : [glyphs];
    const icons = rootDoc.querySelectorAll('button i');
    for (const icon of icons) {
      if (wanted.includes(icon.textContent.trim())) return icon.closest('button');
    }
    return null;
  }

  // The toolbar row is the nearest ancestor shared by the captions toggle and
  // the hang-up button; the cell is the row's child holding the toggle. Inserting
  // inside the cell instead would put us in Meet's own component markup.
  function findToolbarSlot(rootDoc) {
    // Meet renamed the toggle glyph from closed_caption to translate_cc.
    const toggle = findButtonByGlyph(rootDoc, ['translate_cc', 'closed_caption']);
    const hangup = findButtonByGlyph(rootDoc, 'call_end');
    if (!toggle || !hangup) return null;
    let cell = toggle;
    while (cell.parentElement && !cell.parentElement.contains(hangup)) {
      cell = cell.parentElement;
    }
    if (!cell.parentElement) return null;
    return { toggle, cell };
  }

  function buildTranscript(records, meta) {
    const headerLines = [
      `# Meet transcript — ${meta.date}`,
      `# Participants: ${meta.participants.join(', ')}`,
      '',
    ];
    const bodyLines = records.map(
      (r) => `[${formatTime(r.t)}] ${r.speaker}: ${r.text}`
    );
    return headerLines.concat(bodyLines).join('\n') + '\n';
  }

  function buildDownload(records, now) {
    const pad = (n) => String(n).padStart(2, '0');
    const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(
      now.getDate()
    )} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
    const participants = [...new Set(records.map((r) => r.speaker))];
    const content = buildTranscript(records, { date, participants });
    const stamp = date.replace(/[: ]/g, '-');
    const filename = `meet-transcript-${stamp}.txt`;
    return { filename, content };
  }

  const MEET_CODE = /^[a-z]{3}-[a-z]{4}-[a-z]{3}$/;
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
                  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  function parseMeetId(url) {
    let pathname;
    try {
      const parsed = new URL(url);
      pathname = parsed.pathname;
    } catch (e) {
      return null;
    }
    const segments = pathname.split('/').filter(Boolean);
    // Meet moved meetings from /<code> to /meet/<code>.
    if (segments.length === 2 && segments[0] === 'meet') segments.shift();
    if (segments.length !== 1) return null;
    return MEET_CODE.test(segments[0]) ? segments[0] : null;
  }

  function parseMeetTitle(documentTitle, meetId) {
    const withoutSuffix = String(documentTitle || '').replace(/\s*[-–—]\s*Google Meet\s*$/i, '');
    const withoutPrefix = withoutSuffix.replace(/^Meet\s*[-–—]\s*/i, '');
    const title = withoutPrefix.trim();
    if (!title || title.toLowerCase() === 'meet' || title === meetId) return meetId;
    return title;
  }

  function formatSessionDate(startedAt) {
    const d = new Date(startedAt);
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${d.getDate()} ${MONTHS[d.getMonth()]}, ${hh}:${mm}`;
  }

  function sanitizeDownloadPath(input) {
    const raw = String(input == null ? '' : input).trim();
    if (!raw) return { ok: true, value: '', error: '' };
    if (raw.startsWith('~')) {
      return { ok: false, value: '', error: 'Home-relative paths are not allowed.' };
    }
    if (/^[a-zA-Z]:[\\\/]/.test(raw)) {
      return { ok: false, value: '', error: 'Absolute paths are not allowed.' };
    }
    const slashed = raw.replace(/\\/g, '/');
    if (slashed.startsWith('/')) {
      return { ok: false, value: '', error: 'Absolute paths are not allowed.' };
    }
    if (/[<>:"|?*]/.test(slashed) || /[\u0000-\u001f]/.test(slashed)) {
      return { ok: false, value: '', error: 'Path contains characters that are not allowed.' };
    }
    const segments = slashed.split('/').filter(Boolean);
    if (segments.includes('..')) {
      return { ok: false, value: '', error: '".." is not allowed in the path.' };
    }
    if (segments.includes('.')) {
      return { ok: false, value: '', error: '"." is not allowed in the path.' };
    }
    return { ok: true, value: segments.join('/'), error: '' };
  }

  function resolveDownloadTarget(path, filename) {
    const clean = sanitizeDownloadPath(path);
    if (!clean.ok || !clean.value) return { filename, saveAs: true };
    return { filename: `${clean.value}/${filename}`, saveAs: false };
  }

  function sortSessions(sessions) {
    return sessions.slice().sort((a, b) => b.startedAt - a.startedAt);
  }

  function pruneSessions(sessions, limit) {
    const sorted = sortSessions(sessions);
    return { keep: sorted.slice(0, limit), drop: sorted.slice(limit) };
  }

  // A recurring meeting (e.g. a daily) keeps the same code for every occurrence,
  // so the code alone cannot tell today's call from yesterday's. A long silence
  // is the only signal that a new call has started.
  const SESSION_GAP_MS = 2 * 60 * 60 * 1000;

  function lastActivityAt(session) {
    const records = session.records;
    if (!records.length) return session.startedAt;
    return session.t0 + records[records.length - 1].t;
  }

  function isSessionStale(session, now, gapMs) {
    if (!session.records.length) return false;
    return now - lastActivityAt(session) > gapMs;
  }

  function archivedSession(session) {
    return { ...session, meetId: `${session.meetId}@${session.startedAt}` };
  }

  function freshSession(meetId, now) {
    return { meetId, title: meetId, startedAt: now, t0: now, nextId: 1, records: [] };
  }

  function migrateLegacyTranscript(oldValue, now) {
    if (!oldValue || !Array.isArray(oldValue.records) || !oldValue.records.length) return null;
    const t0 = typeof oldValue.t0 === 'number' ? oldValue.t0 : now;
    const maxId = oldValue.records.reduce((m, r) => Math.max(m, r.id), 0);
    return {
      meetId: 'legacy',
      title: 'Previous recording',
      startedAt: t0,
      t0,
      nextId: maxId + 1,
      records: oldValue.records,
    };
  }

  const api = {
    formatTime,
    parseRow,
    getCaptionRows,
    findCaptionsContainer,
    pickContainer,
    findToolbarSlot,
    buildTranscript,
    buildDownload,
    parseMeetId,
    parseMeetTitle,
    formatSessionDate,
    sanitizeDownloadPath,
    resolveDownloadTarget,
    sortSessions,
    pruneSessions,
    migrateLegacyTranscript,
    SESSION_GAP_MS,
    lastActivityAt,
    isSessionStale,
    archivedSession,
    freshSession,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.MeetCaptionsCore = api;
  }
})(typeof self !== 'undefined' ? self : this);