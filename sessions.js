(function (root) {
  const core = root.MeetCaptionsCore;
  const SESSION_PREFIX = 'mceSession:';
  const ACTIVE_KEY = 'mceActiveMeetId';
  const SETTINGS_KEY = 'mceSettings';
  const LEGACY_KEY = 'meetTranscript';
  const SESSION_LIMIT = 20;
  const ACTIVE_TTL_MS = 5000;

  function keyFor(meetId) {
    return SESSION_PREFIX + meetId;
  }

  async function loadAll() {
    const all = await chrome.storage.local.get(null);
    const sessions = Object.keys(all)
      .filter((key) => key.startsWith(SESSION_PREFIX))
      .map((key) => all[key])
      .filter(
        (session) =>
          session && typeof session.startedAt === 'number' && Array.isArray(session.records)
      );
    return core.sortSessions(sessions);
  }

  async function load(meetId) {
    const key = keyFor(meetId);
    const data = await chrome.storage.local.get(key);
    return data[key] || null;
  }

  async function save(session) {
    await chrome.storage.local.set({ [keyFor(session.meetId)]: session });
  }

  async function remove(meetId) {
    await chrome.storage.local.remove(keyFor(meetId));
  }

  async function touchActive(meetId) {
    await chrome.storage.local.set({ [ACTIVE_KEY]: { meetId, updatedAt: Date.now() } });
  }

  async function getActiveMeetId() {
    const data = await chrome.storage.local.get(ACTIVE_KEY);
    const active = data[ACTIVE_KEY];
    if (!active || typeof active.updatedAt !== 'number') return null;
    if (Date.now() - active.updatedAt > ACTIVE_TTL_MS) return null;
    return active.meetId;
  }

  async function loadSettings() {
    const data = await chrome.storage.local.get(SETTINGS_KEY);
    const saved = data[SETTINGS_KEY];
    return { downloadPath: (saved && saved.downloadPath) || '' };
  }

  async function saveSettings(settings) {
    const value = { downloadPath: settings.downloadPath || '' };
    await chrome.storage.local.set({ [SETTINGS_KEY]: value });
  }

  async function runStartupMaintenance() {
    const data = await chrome.storage.local.get(LEGACY_KEY);
    if (LEGACY_KEY in data) {
      const migrated = core.migrateLegacyTranscript(data[LEGACY_KEY], Date.now());
      if (migrated) await save(migrated);
      await chrome.storage.local.remove(LEGACY_KEY);
    }
    const sessions = await loadAll();
    const pruned = core.pruneSessions(sessions, SESSION_LIMIT);
    if (pruned.drop.length) {
      await chrome.storage.local.remove(pruned.drop.map((s) => keyFor(s.meetId)));
    }
  }

  root.MeetCaptionsSessions = {
    SESSION_PREFIX,
    loadAll,
    load,
    save,
    remove,
    touchActive,
    getActiveMeetId,
    loadSettings,
    saveSettings,
    runStartupMaintenance,
  };
})(typeof self !== 'undefined' ? self : this);
