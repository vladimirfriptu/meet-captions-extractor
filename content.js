(function () {
  const core = self.MeetCaptionsCore;
  const sessionStore = self.MeetCaptionsSessions;
  const previousList = self.MeetCaptionsPreviousList;
  const relay = self.MeetCaptionsRelay.createRelay();
  const RELAY_PROBE_MS = 5000;
  const BUTTON_ID = 'mce-cc-btn';
  const PANEL_ID = 'mce-panel';
  const PANEL_WIDTH = 340;
  const PREVIEW_LIMIT = 30;

  const state = {
    meetId: null,
    session: null,
    sessionStored: false,
    previous: [],
    nodeToId: new WeakMap(),
    container: null,
    observer: null,
    toolbarBtn: null,
    toolbarCell: null,
    trackingToolbar: false,
    countEl: null,
    panel: null,
    panelOpen: false,
  };

  function activeRecords() {
    return state.session ? state.session.records : [];
  }

  let persistTimer = null;
  let tickTimer = null;
  // Archiving must finish before the fresh session writes to the same key,
  // or the late remove() would delete the new transcript.
  let rotation = Promise.resolve();
  let orphaned = false;

  // Reloading or updating the extension kills this script's context but leaves
  // it running in already-open Meet tabs. Every chrome.* call then fails, once
  // per tick, forever. chrome.runtime.id going undefined is the signal.
  function extensionAlive() {
    return !orphaned && Boolean(chrome.runtime && chrome.runtime.id);
  }

  function shutDownOrphan() {
    if (orphaned) return;
    orphaned = true;
    if (tickTimer !== null) clearInterval(tickTimer);
    if (persistTimer !== null) clearTimeout(persistTimer);
    detachObserver();
    removeToolbarButton();
    console.warn('[mce] extension was reloaded — reload this tab to keep recording.');
  }

  // A session earns its storage key only once it has something worth keeping.
  // Opening a meeting link and never joining must leave nothing behind, or the
  // empty row would both offer a dead download and, being the newest session,
  // evict a genuine older transcript when the 20-session cap bites.
  function flushPersist() {
    if (!state.session || !state.sessionStored) return;
    if (!extensionAlive()) {
      shutDownOrphan();
      return;
    }
    const session = state.session;
    try {
      rotation
        .then(() => sessionStore.save(session))
        .catch((e) => {
          console.warn('[mce] persist failed:', e.message);
        });
    } catch (e) {
      shutDownOrphan();
    }
  }

  function persist() {
    if (persistTimer !== null) return;
    persistTimer = setTimeout(() => {
      persistTimer = null;
      flushPersist();
    }, 1000);
  }

  function archiveStale(stale) {
    const archived = core.archivedSession(stale);
    rotation = rotation
      .then(async () => {
        await sessionStore.save(archived);
        await sessionStore.remove(stale.meetId);
        await refreshPrevious();
      })
      .catch((e) => {
        console.warn('[mce] archiving the previous call failed:', e.message);
      });
  }

  function startFreshSession() {
    const stale = state.session;
    archiveStale(stale);
    state.session = core.freshSession(stale.meetId, Date.now());
    state.sessionStored = false;
    state.nodeToId = new WeakMap();
    if (persistTimer !== null) {
      clearTimeout(persistTimer);
      persistTimer = null;
    }
  }

  function downloadSession(session) {
    if (!session || !session.records.length) return;
    if (!extensionAlive()) {
      shutDownOrphan();
      return;
    }
    const download = core.buildDownload(session.records, new Date(session.startedAt));
    chrome.runtime.sendMessage({
      type: 'mce-download',
      filename: download.filename,
      content: download.content,
    });
  }

  async function deleteSession(meetId) {
    try {
      await sessionStore.remove(meetId);
      await refreshPrevious();
    } catch (e) {
      console.warn('[mce] delete failed:', e.message);
    }
  }

  // Clearing drops the key rather than storing an empty session: an emptied
  // session is invisible in both lists, so a stored one would be undeletable
  // while still holding a slot against the 20-session cap.
  function clearTranscript() {
    if (!state.session) return;
    const now = Date.now();
    state.session.records = [];
    state.session.nextId = 1;
    state.session.t0 = now;
    state.session.startedAt = now;
    state.nodeToId = new WeakMap();
    if (persistTimer !== null) {
      clearTimeout(persistTimer);
      persistTimer = null;
    }
    if (state.sessionStored) {
      state.sessionStored = false;
      sessionStore.remove(state.session.meetId).catch((e) => {
        console.warn('[mce] clear failed:', e.message);
      });
    }
    updateCount();
    renderPanel();
  }

  // ---- in-page panel ---------------------------------------------------

  function buildPanel() {
    const panel = document.createElement('div');
    panel.id = PANEL_ID;
    panel.innerHTML =
      '<header><h1>Meet Captions Extractor</h1>' +
      '<span class="mce-status"></span></header>' +
      '<ul class="mce-list"></ul>' +
      '<div class="mce-actions">' +
      '<button class="mce-btn" data-act="clear">Clear</button>' +
      '<button class="mce-btn mce-btn--primary" data-act="download">Download .txt</button>' +
      '</div>' +
      '<div class="mce-prev" hidden>' +
      '<h2>Previous meetings</h2>' +
      '<ul class="mce-prev-list"></ul>' +
      '</div>';
    const downloadBtn = panel.querySelector('[data-act="download"]');
    const clearBtn = panel.querySelector('[data-act="clear"]');
    downloadBtn.addEventListener('click', () => downloadSession(state.session));
    clearBtn.addEventListener('click', clearTranscript);
    return panel;
  }

  function renderPanel() {
    const panel = state.panel;
    if (!panel || !state.panelOpen) return;
    const records = activeRecords();
    const count = records.length;

    const status = panel.querySelector('.mce-status');
    status.textContent = count
      ? `${count} line${count === 1 ? '' : 's'} recorded`
      : 'Open captions (CC) to start recording.';

    const downloadBtn = panel.querySelector('[data-act="download"]');
    const clearBtn = panel.querySelector('[data-act="clear"]');
    downloadBtn.disabled = count === 0;
    downloadBtn.textContent = count ? `Download .txt (${count})` : 'Download .txt';
    clearBtn.disabled = count === 0;

    const list = panel.querySelector('.mce-list');
    list.textContent = '';
    const recent = records.slice(-PREVIEW_LIMIT);
    for (const r of recent) {
      const li = document.createElement('li');

      const time = document.createElement('span');
      time.className = 'mce-time';
      time.textContent = core.formatTime(r.t);

      const speaker = document.createElement('span');
      speaker.className = 'mce-speaker';
      speaker.textContent = r.speaker;

      const text = document.createElement('span');
      text.className = 'mce-text';
      text.textContent = r.text;

      li.append(time, speaker, text);
      list.appendChild(li);
    }
    list.scrollTop = list.scrollHeight;

    const prev = panel.querySelector('.mce-prev');
    const prevList = panel.querySelector('.mce-prev-list');
    const shown = previousList.render(prevList, state.previous, {
      classPrefix: 'mce-prev-',
      buttonClass: 'mce-icon-btn',
      onDownload: downloadSession,
      onDelete: deleteSession,
    });
    prev.hidden = shown === 0;
  }

  function positionPanel() {
    if (!state.panel || !state.toolbarBtn) return;
    const rect = state.toolbarBtn.getBoundingClientRect();
    const maxLeft = window.innerWidth - PANEL_WIDTH - 8;
    const wanted = rect.left + rect.width / 2 - PANEL_WIDTH / 2;
    const left = Math.max(8, Math.min(wanted, maxLeft));
    state.panel.style.left = `${left}px`;
    state.panel.style.bottom = `${window.innerHeight - rect.top + 8}px`;
  }

  function openPanel() {
    if (!state.panel) {
      state.panel = buildPanel();
      document.body.appendChild(state.panel);
    }
    state.panel.style.display = 'flex';
    state.panelOpen = true;
    positionPanel();
    renderPanel();
  }

  function closePanel() {
    if (state.panel) state.panel.style.display = 'none';
    state.panelOpen = false;
  }

  function togglePanel() {
    if (state.panelOpen) closePanel();
    else openPanel();
  }

  // ---- toolbar button --------------------------------------------------

  function buildToolbarButton(toggle) {
    const btn = document.createElement('button');
    btn.id = BUTTON_ID;
    btn.type = 'button';
    btn.title = 'Meet Captions Extractor';
    btn.style.width = `${toggle.offsetWidth || 48}px`;
    btn.style.height = `${toggle.offsetHeight || 48}px`;
    btn.style.borderRadius = getComputedStyle(toggle).borderRadius;
    btn.style.visibility = 'hidden';
    btn.innerHTML =
      '<svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor" aria-hidden="true">' +
      '<path d="M19 4H5c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm-8 7H9.5v-.5h-2v3h2V13H11v1c0 .55-.45 1-1 1H7c-.55 0-1-.45-1-1v-4c0-.55.45-1 1-1h3c.55 0 1 .45 1 1v1zm7 0h-1.5v-.5h-2v3h2V13H18v1c0 .55-.45 1-1 1h-3c-.55 0-1-.45-1-1v-4c0-.55.45-1 1-1h3c.55 0 1 .45 1 1v1z"/>' +
      '</svg><span class="mce-cc-count" hidden>0</span>';
    btn.addEventListener('click', togglePanel);
    return btn;
  }

  let slotMissLogged = false;
  function logSlotMiss() {
    if (slotMissLogged) return;
    slotMissLogged = true;
    const glyphs = Array.from(document.querySelectorAll('button i, button [class*="icon"], button svg'))
      .slice(0, 40)
      .map((el) => `${el.tagName}.${el.className && el.className.baseVal !== undefined ? el.className.baseVal : el.className}="${(el.textContent || '').trim().slice(0, 30)}"`);
    const labelled = Array.from(document.querySelectorAll('button[aria-label]'))
      .map((b) => b.getAttribute('aria-label'));
    console.warn('[mce] toolbar slot not found. glyph elements:', glyphs, 'button aria-labels:', labelled);
  }

  function injectToolbarButton() {
    const existing = document.getElementById(BUTTON_ID);
    if (existing) {
      state.toolbarBtn = existing;
      state.countEl = existing.querySelector('.mce-cc-count');
      return;
    }
    const slot = core.findToolbarSlot(document);
    if (!slot) {
      logSlotMiss();
      return;
    }
    const btn = buildToolbarButton(slot.toggle);
    document.body.appendChild(btn);
    state.toolbarBtn = btn;
    state.toolbarCell = slot.cell;
    state.countEl = btn.querySelector('.mce-cc-count');
    trackToolbar();
  }

  // The toolbar row is React-managed and centred: a foreign child there is
  // dropped on every re-render and each re-insert shifts the whole row. So the
  // button lives on <body> and follows the row's geometry instead.
  function positionToolbarButton() {
    const btn = state.toolbarBtn;
    if (!btn) return;
    if (!state.toolbarCell || !document.contains(state.toolbarCell)) {
      const slot = core.findToolbarSlot(document);
      state.toolbarCell = slot ? slot.cell : null;
    }
    const cell = state.toolbarCell;
    if (!cell) {
      btn.style.visibility = 'hidden';
      return;
    }
    const rowRect = cell.parentElement.getBoundingClientRect();
    const cellRect = cell.getBoundingClientRect();
    // Meet slides the bar off-screen when idle; the button must go with it.
    const shown = rowRect.height > 0 && rowRect.bottom <= window.innerHeight + 1;
    btn.style.visibility = shown ? 'visible' : 'hidden';
    const maxLeft = window.innerWidth - btn.offsetWidth - 8;
    btn.style.left = `${Math.min(rowRect.right + 8, maxLeft)}px`;
    btn.style.top = `${cellRect.top}px`;
  }

  function trackToolbar() {
    if (state.trackingToolbar) return;
    state.trackingToolbar = true;
    const frame = () => {
      if (!state.toolbarBtn) {
        state.trackingToolbar = false;
        return;
      }
      positionToolbarButton();
      if (state.panelOpen) positionPanel();
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  function removeToolbarButton() {
    const existing = document.getElementById(BUTTON_ID);
    if (existing) existing.remove();
    state.toolbarBtn = null;
    state.toolbarCell = null;
    state.countEl = null;
    closePanel();
  }

  function updateCount() {
    if (!state.countEl) return;
    const count = activeRecords().length;
    state.countEl.textContent = String(count);
    state.countEl.hidden = count === 0;
  }

  function syncToolbar() {
    if (!state.container) {
      removeToolbarButton();
      return;
    }
    if (!state.toolbarBtn || !document.contains(state.toolbarBtn)) {
      injectToolbarButton();
    }
    updateCount();
    renderPanel();
  }

  function injectStyles() {
    if (document.getElementById('mce-styles')) return;
    const style = document.createElement('style');
    style.id = 'mce-styles';
    style.textContent = [
      `#${BUTTON_ID}{position:fixed;z-index:2147483646;display:inline-flex;align-items:center;`,
      `justify-content:center;margin:0;padding:0;border:none;border-radius:50%;`,
      `background:rgba(255,255,255,.10);color:#e8eaed;cursor:pointer;box-sizing:border-box;}`,
      `#${BUTTON_ID}:hover{background:rgba(255,255,255,.18);}`,
      `#${BUTTON_ID} svg{display:block;width:24px;height:24px;}`,
      `#${BUTTON_ID} .mce-cc-count{position:absolute;top:-2px;right:-2px;min-width:18px;`,
      `height:18px;padding:0 4px;border-radius:9px;background:#1a73e8;color:#fff;`,
      `font:600 11px/18px Roboto,Arial,sans-serif;text-align:center;box-sizing:border-box;}`,
      `#${BUTTON_ID} .mce-cc-count[hidden]{display:none;}`,

      `#${PANEL_ID}{position:fixed;z-index:2147483647;width:${PANEL_WIDTH}px;max-height:60vh;`,
      `display:flex;flex-direction:column;background:#202124;color:#e8eaed;border-radius:12px;`,
      `box-shadow:0 4px 24px rgba(0,0,0,.5);overflow:hidden;`,
      `font:13px/1.4 Roboto,Arial,sans-serif;}`,
      `#${PANEL_ID} header{padding:12px 14px 8px;border-bottom:1px solid #3c4043;}`,
      `#${PANEL_ID} h1{margin:0;font-size:14px;font-weight:500;}`,
      `#${PANEL_ID} .mce-status{display:block;margin-top:2px;font-size:11px;color:#9aa0a6;}`,
      `#${PANEL_ID} .mce-list{list-style:none;margin:0;padding:8px 14px;overflow-y:auto;flex:1;}`,
      `#${PANEL_ID} .mce-list:empty::after{content:"No captions recorded yet.";`,
      `color:#9aa0a6;font-style:italic;}`,
      `#${PANEL_ID} .mce-list li{padding:4px 0;border-bottom:1px solid #2a2b2e;word-break:break-word;}`,
      `#${PANEL_ID} .mce-list li:last-child{border-bottom:none;}`,
      `#${PANEL_ID} .mce-time{margin-right:6px;color:#9aa0a6;font-variant-numeric:tabular-nums;}`,
      `#${PANEL_ID} .mce-speaker{margin-right:4px;font-weight:500;}`,
      `#${PANEL_ID} .mce-speaker::after{content:":";}`,
      `#${PANEL_ID} .mce-actions{display:flex;gap:8px;padding:10px 14px;border-top:1px solid #3c4043;}`,
      `#${PANEL_ID} .mce-btn{flex:1;padding:8px 10px;border:1px solid #5f6368;border-radius:6px;`,
      `background:transparent;color:#8ab4f8;font:inherit;font-weight:500;cursor:pointer;}`,
      `#${PANEL_ID} .mce-btn:hover{background:rgba(255,255,255,.06);}`,
      `#${PANEL_ID} .mce-btn:disabled{color:#5f6368;cursor:default;background:transparent;}`,
      `#${PANEL_ID} .mce-btn--primary{background:#1a73e8;border-color:#1a73e8;color:#fff;}`,
      `#${PANEL_ID} .mce-btn--primary:hover{background:#1b66c9;}`,
      `#${PANEL_ID} .mce-btn--primary:disabled{background:#3c4043;border-color:#3c4043;color:#9aa0a6;}`,
      `#${PANEL_ID} .mce-prev{border-top:1px solid #3c4043;padding:8px 14px 10px;`,
      `max-height:30vh;overflow-y:auto;}`,
      `#${PANEL_ID} .mce-prev[hidden]{display:none;}`,
      `#${PANEL_ID} .mce-prev h2{margin:0 0 6px;font-size:11px;font-weight:500;`,
      `text-transform:uppercase;letter-spacing:.5px;color:#9aa0a6;}`,
      `#${PANEL_ID} .mce-prev-list{list-style:none;margin:0;padding:0;}`,
      `#${PANEL_ID} .mce-prev-list li{display:flex;align-items:center;gap:8px;padding:5px 0;}`,
      `#${PANEL_ID} .mce-prev-meta{flex:1;min-width:0;}`,
      `#${PANEL_ID} .mce-prev-title{display:block;overflow:hidden;text-overflow:ellipsis;`,
      `white-space:nowrap;}`,
      `#${PANEL_ID} .mce-prev-date{display:block;font-size:11px;color:#9aa0a6;}`,
      `#${PANEL_ID} .mce-icon-btn{padding:4px 8px;border:1px solid #5f6368;border-radius:6px;`,
      `background:transparent;color:#8ab4f8;font:inherit;cursor:pointer;white-space:nowrap;}`,
      `#${PANEL_ID} .mce-icon-btn:hover{background:rgba(255,255,255,.06);}`,
    ].join('');
    document.documentElement.appendChild(style);
  }

  // ---- recording -------------------------------------------------------

  function ingest() {
    if (!state.container) return;
    const rows = core.getCaptionRows(state.container);
    for (const row of rows) {
      const parsed = core.parseRow(row);
      if (!parsed) continue;
      if (
        !state.nodeToId.has(row) &&
        core.isSessionStale(state.session, Date.now(), core.SESSION_GAP_MS)
      ) {
        startFreshSession();
      }
      if (state.nodeToId.has(row)) {
        const id = state.nodeToId.get(row);
        const rec = state.session.records.find((r) => r.id === id);
        if (rec) {
          rec.speaker = parsed.speaker;
          rec.text = parsed.text;
        }
      } else {
        const id = state.session.nextId++;
        state.nodeToId.set(row, id);
        const t = Date.now() - state.session.t0;
        state.session.records.push({ id, speaker: parsed.speaker, text: parsed.text, t });
      }
    }
    if (state.session.records.length) state.sessionStored = true;
    persist();
    syncToolbar();
  }

  function tryAttach() {
    if (!state.session) {
      detachObserver();
      syncToolbar();
      return;
    }
    const container = core.pickContainer(document, state.container);
    if (container !== state.container) {
      if (state.observer) state.observer.disconnect();
      state.container = container;
      state.observer = null;
      state.nodeToId = new WeakMap();
      if (container) {
        state.observer = new MutationObserver(() => ingest());
        state.observer.observe(container, {
          childList: true,
          subtree: true,
          characterData: true,
        });
        ingest();
      }
    }

    syncToolbar();
  }

  function detachObserver() {
    if (state.observer) state.observer.disconnect();
    state.observer = null;
    state.container = null;
  }

  async function refreshPrevious() {
    const all = await sessionStore.loadAll();
    state.previous = all.filter((s) => s.meetId !== state.meetId);
    renderPanel();
  }

  async function switchSession(meetId) {
    detachObserver();
    if (persistTimer !== null) {
      // A throttled write still pending when the meeting changes would
      // otherwise be lost or, worse, land after the session swap.
      clearTimeout(persistTimer);
      persistTimer = null;
      flushPersist();
    }
    state.meetId = meetId;
    state.nodeToId = new WeakMap();
    try {
      if (!meetId) {
        state.session = null;
        state.sessionStored = false;
      } else {
        const existing = await sessionStore.load(meetId);
        if (existing && !core.isSessionStale(existing, Date.now(), core.SESSION_GAP_MS)) {
          state.session = existing;
          state.sessionStored = true;
        } else {
          if (existing) archiveStale(existing);
          state.session = core.freshSession(meetId, Date.now());
          state.sessionStored = false;
        }
      }
      await refreshPrevious();
    } catch (e) {
      console.warn('[mce] switchSession failed:', e.message);
      // Reset to null (not the target meetId) so the next tick's
      // meetId !== state.meetId check is true again and retries the switch,
      // instead of treating this broken half-state as the current session.
      state.meetId = null;
      state.session = null;
      state.sessionStored = false;
    }
    syncToolbar();
  }

  function syncTitle() {
    if (!state.session) return;
    const title = core.parseMeetTitle(document.title, state.session.meetId);
    const isPlaceholder = !state.session.title || state.session.title === state.session.meetId;
    if (isPlaceholder && title !== state.session.title) {
      state.session.title = title;
      persist();
    }
  }

  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg || msg.type !== 'mce-reset') return;
    // The popup shows whichever tab last wrote the active-meeting heartbeat, but
    // sends the reset to the foreground tab — which may be a different meeting.
    // Wiping the wrong transcript is unrecoverable, so a mismatch is a no-op.
    if (msg.meetId !== state.meetId) return;
    clearTranscript();
  });

  document.addEventListener(
    'click',
    (e) => {
      if (!state.panelOpen) return;
      if (state.panel && state.panel.contains(e.target)) return;
      if (state.toolbarBtn && state.toolbarBtn.contains(e.target)) return;
      closePanel();
    },
    true
  );

  window.addEventListener('resize', () => {
    if (state.panelOpen) positionPanel();
  });

  let lastProbeAt = 0;
  let relayBusy = false;

  function relayCall(method, path, body) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({ type: 'mce-relay', method, path, body }, (reply) => {
          const failed = chrome.runtime.lastError || !reply;
          resolve(failed ? { ok: false } : reply);
        });
      } catch (e) {
        resolve({ ok: false });
      }
    });
  }

  // Optional CLI service: probe while it is down, push deltas while it is up.
  async function relayStep() {
    if (relayBusy || !state.session) return;
    relayBusy = true;
    try {
      if (!relay.isAlive()) {
        const now = Date.now();
        if (now - lastProbeAt < RELAY_PROBE_MS) return;
        lastProbeAt = now;
        const probe = await relayCall('GET', '/health');
        if (probe.ok) relay.setAlive(true);
        else return;
      }
      const payload = relay.buildPayload(state.session);
      if (!payload) return;
      // Captions keep arriving during the await, so count now, not after it.
      const expectedCount = state.session.records.length;
      const reply = await relayCall('POST', '/captions', payload);
      if (!reply.ok) relay.setAlive(false);
      else if (reply.data) relay.acknowledge(reply.data.records, expectedCount);
    } finally {
      relayBusy = false;
    }
  }

  async function tick() {
    if (!extensionAlive()) {
      shutDownOrphan();
      return;
    }
    try {
      const meetId = core.parseMeetId(location.href);
      if (meetId !== state.meetId) await switchSession(meetId);
      if (state.meetId) {
        syncTitle();
        sessionStore.touchActive(state.meetId).catch(() => {});
      }
      tryAttach();
      relayStep();
    } catch (e) {
      if (!extensionAlive()) {
        shutDownOrphan();
        return;
      }
      console.warn('[mce] tick failed:', e.message);
    }
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !extensionAlive()) return;
    const keys = Object.keys(changes);
    const ownKey = sessionStore.SESSION_PREFIX + state.meetId;
    const touchesOther = keys.some(
      (key) => key.startsWith(sessionStore.SESSION_PREFIX) && key !== ownKey
    );
    if (touchesOther) {
      refreshPrevious().catch((e) => {
        console.warn('[mce] previous list refresh failed:', e.message);
      });
    }
  });

  injectStyles();
  sessionStore
    .runStartupMaintenance()
    .catch((e) => {
      console.warn('[mce] startup maintenance failed:', e.message);
    })
    .then(tick);
  tickTimer = setInterval(tick, 1000);

  // Debug handles for manual inspection from the DevTools console.
  self.__mceState = state;
  self.__mceIngest = ingest;
})();
