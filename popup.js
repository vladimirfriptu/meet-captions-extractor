const core = window.MeetCaptionsCore;
const sessionStore = window.MeetCaptionsSessions;
const previousList = window.MeetCaptionsPreviousList;
const MAX_PREVIEW = 30;

const statusEl = document.getElementById('status');
const listEl = document.getElementById('messages');
const downloadBtn = document.getElementById('download');
const clearBtn = document.getElementById('clear');
const previousEl = document.getElementById('previous');
const previousListEl = document.getElementById('previous-list');

const view = { active: null, previous: [] };

async function loadView() {
  const activeMeetId = await sessionStore.getActiveMeetId();
  const all = await sessionStore.loadAll();
  view.active = activeMeetId ? all.find((s) => s.meetId === activeMeetId) || null : null;
  view.previous = all.filter((s) => !view.active || s.meetId !== view.active.meetId);
  render();
}

function render() {
  const records = view.active ? view.active.records : [];
  const count = records.length;
  statusEl.textContent = count
    ? `${count} line${count === 1 ? '' : 's'} recorded`
    : 'Open captions (CC) in a Meet call to start recording.';
  downloadBtn.disabled = count === 0;
  clearBtn.disabled = count === 0;
  downloadBtn.textContent = count ? `Download .txt (${count})` : 'Download .txt';

  listEl.textContent = '';
  const recent = records.slice(-MAX_PREVIEW);
  for (const r of recent) {
    const li = document.createElement('li');

    const time = document.createElement('span');
    time.className = 'time';
    time.textContent = core.formatTime(r.t);

    const speaker = document.createElement('span');
    speaker.className = 'speaker';
    speaker.textContent = r.speaker;

    const text = document.createElement('span');
    text.className = 'text';
    text.textContent = r.text;

    li.append(time, speaker, text);
    listEl.appendChild(li);
  }
  listEl.scrollTop = listEl.scrollHeight;

  const shown = previousList.render(previousListEl, view.previous, {
    classPrefix: 'previous-',
    buttonClass: 'icon-btn',
    onDownload: downloadSession,
    onDelete: deleteSession,
  });
  previousEl.hidden = shown === 0;
}

function downloadSession(session) {
  if (!session || !session.records.length) return;
  const result = core.buildDownload(session.records, new Date(session.startedAt));
  chrome.runtime.sendMessage({
    type: 'mce-download',
    filename: result.filename,
    content: result.content,
  });
}

async function deleteSession(meetId) {
  await sessionStore.remove(meetId);
  await loadView();
}

function clearActive() {
  if (!view.active) return;
  const meetId = view.active.meetId;
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    const tab = tabs[0];
    if (tab && tab.id != null) {
      // The receiver drops the message unless meetId matches its own session:
      // the foreground tab is not necessarily the meeting rendered above.
      chrome.tabs.sendMessage(tab.id, { type: 'mce-reset', meetId }, () => {
        void chrome.runtime.lastError;
      });
    }
  });
}

downloadBtn.addEventListener('click', () => downloadSession(view.active));
clearBtn.addEventListener('click', clearActive);

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  const touchesSession = Object.keys(changes).some((key) =>
    key.startsWith(sessionStore.SESSION_PREFIX)
  );
  if (touchesSession) loadView();
});

loadView();

const pathInput = document.getElementById('download-path');
const pathHint = document.getElementById('path-hint');
const DEFAULT_HINT = 'Inside your Downloads folder. Empty → ask every time.';

let pathSaveTimer = null;
let pendingPath = null;

function flushPathSetting() {
  if (pathSaveTimer !== null) {
    clearTimeout(pathSaveTimer);
    pathSaveTimer = null;
  }
  if (pendingPath === null) return;
  const path = pendingPath;
  pendingPath = null;
  sessionStore.saveSettings({ downloadPath: path });
}

function onPathInput() {
  const check = core.sanitizeDownloadPath(pathInput.value);
  pathHint.textContent = check.ok ? DEFAULT_HINT : check.error;
  pathHint.classList.toggle('hint--error', !check.ok);

  // An edit that turns the path invalid must also drop the save queued by the
  // last valid keystroke, or the field and storage end up disagreeing.
  if (pathSaveTimer !== null) {
    clearTimeout(pathSaveTimer);
    pathSaveTimer = null;
  }
  if (!check.ok) {
    pendingPath = null;
    return;
  }

  pendingPath = check.value;
  pathSaveTimer = setTimeout(flushPathSetting, 400);
}

async function loadPathSetting() {
  const settings = await sessionStore.loadSettings();
  pathInput.value = settings.downloadPath;
}

pathInput.addEventListener('input', onPathInput);

// The popup document is destroyed the moment it loses focus, taking the pending
// debounce timer with it — without this the last thing typed is silently lost.
window.addEventListener('pagehide', flushPathSetting);
pathInput.addEventListener('change', flushPathSetting);

loadPathSetting();
