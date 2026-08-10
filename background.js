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
  const settings = await sessionStore.loadSettings();
  const target = core.resolveDownloadTarget(settings.downloadPath, msg.filename);
  try {
    await chrome.downloads.download({
      url: toDataUrl(msg.content),
      filename: target.filename,
      saveAs: target.saveAs,
    });
  } catch (e) {
    console.warn('[mce] download failed:', e.message);
  }
}

chrome.runtime.onMessage.addListener((msg) => {
  if (msg && msg.type === 'mce-download') handleDownload(msg);
});

// The content script also runs maintenance, but only on a Meet page. Running it
// here means an upgrading user finds their migrated transcript in the popup even
// if they never open Meet again.
chrome.runtime.onInstalled.addListener(() => {
  sessionStore.runStartupMaintenance().catch((e) => {
    console.warn('[mce] startup maintenance failed:', e.message);
  });
});
