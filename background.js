importScripts('core.js', 'sessions.js');

const core = self.MeetCaptionsCore;
const sessionStore = self.MeetCaptionsSessions;

// MV3 service workers have no URL.createObjectURL, so the transcript travels to
// chrome.downloads as a data URL. btoa needs latin1, hence the byte-wise walk.
function toDataUrl(content) {
  const bytes = new TextEncoder().encode(content);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `data:text/plain;charset=utf-8;base64,${btoa(binary)}`;
}

async function handleDownload(msg) {
  let target = { filename: msg.filename, saveAs: true };
  try {
    const settings = await sessionStore.loadSettings();
    target = core.resolveDownloadTarget(settings.downloadPath, msg.filename);
  } catch (e) {
    console.warn('[mce] settings read failed, falling back to the save dialog:', e.message);
  }

  const url = toDataUrl(msg.content);
  try {
    await chrome.downloads.download({ url, filename: target.filename, saveAs: target.saveAs });
    return;
  } catch (e) {
    console.warn('[mce] download failed:', e.message);
  }

  // Chrome validates filenames more strictly than sanitizeDownloadPath does, so a
  // configured folder it rejects would otherwise make the button do nothing at all.
  if (target.saveAs) return;
  try {
    await chrome.downloads.download({ url, filename: msg.filename, saveAs: true });
  } catch (e) {
    console.warn('[mce] download retry failed:', e.message);
  }
}

chrome.runtime.onMessage.addListener((msg) => {
  if (msg && msg.type === 'mce-download') handleDownload(msg);
});

// Optional CLI service (cli/). The content script cannot fetch http://127.0.0.1
// from an https page without mixed-content trouble, so it asks this worker. A
// failed fetch is the normal "service not running" case and stays silent.
const RELAY_BASE = 'http://127.0.0.1:47821';

async function handleRelay(msg) {
  try {
    const init = { method: msg.method };
    if (msg.body !== undefined) {
      init.headers = { 'content-type': 'application/json' };
      init.body = JSON.stringify(msg.body);
    }
    const res = await fetch(`${RELAY_BASE}${msg.path}`, init);
    let data = null;
    try {
      data = await res.json();
    } catch (e) {
      data = null;
    }
    return { ok: res.ok, data };
  } catch (e) {
    return { ok: false };
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.type !== 'mce-relay') return false;
  handleRelay(msg).then(sendResponse);
  return true;
});

// The content script also runs maintenance, but only on a Meet page. Running it
// here means an upgrading user finds their migrated transcript in the popup even
// if they never open Meet again.
chrome.runtime.onInstalled.addListener(() => {
  sessionStore.runStartupMaintenance().catch((e) => {
    console.warn('[mce] startup maintenance failed:', e.message);
  });
});
