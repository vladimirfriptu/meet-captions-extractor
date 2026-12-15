const core = require('../core.js');

function badPayload(message) {
  const error = new Error(message);
  error.code = 'BAD_PAYLOAD';
  return error;
}

function validate(payload) {
  if (!payload || typeof payload !== 'object') throw badPayload('payload must be an object');
  if (typeof payload.meetId !== 'string' || !payload.meetId) throw badPayload('meetId is required');
  if (!Array.isArray(payload.records)) throw badPayload('records must be an array');
  for (const r of payload.records) {
    const ok =
      r && Number.isFinite(r.id) && Number.isFinite(r.t) &&
      typeof r.speaker === 'string' && typeof r.text === 'string';
    if (!ok) throw badPayload('invalid record');
  }
}

function createStore({ now = Date.now, finalAfterMs = 3000, activeWindowMs = 30000 } = {}) {
  let meetId = null;
  let title = '';
  let startedAt = 0;
  let lastUpdateAt = 0;
  let finalTimer = null;
  const records = new Map();
  const finalized = new Set();
  const subscribers = new Set();
  const finishWaiters = new Set();
  let idleTimer = null;

  function emit(record, final) {
    const event = { id: record.id, speaker: record.speaker, text: record.text, t: record.t, final };
    for (const fn of Array.from(subscribers)) fn(event);
  }

  function clearTimer() {
    if (finalTimer !== null) clearTimeout(finalTimer);
    finalTimer = null;
  }

  function finalize(record) {
    if (finalized.has(record.id)) return;
    finalized.add(record.id);
    emit(record, true);
  }

  function latestRecord() {
    let latest = null;
    for (const r of records.values()) if (!latest || r.id > latest.id) latest = r;
    return latest;
  }

  function finishInfo() {
    return { meetId, title, records: records.size };
  }

  function armIdleTimer() {
    if (idleTimer !== null) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      idleTimer = null;
      const waiters = Array.from(finishWaiters);
      finishWaiters.clear();
      for (const fn of waiters) fn(finishInfo());
    }, activeWindowMs);
  }

  // The meeting counts as finished when no push arrived for activeWindowMs.
  function onFinish(fn) {
    if (meetId !== null && !health().active) {
      fn(finishInfo());
      return () => {};
    }
    finishWaiters.add(fn);
    return () => finishWaiters.delete(fn);
  }

  function reset(nextMeetId) {
    clearTimer();
    records.clear();
    finalized.clear();
    meetId = nextMeetId;
  }

  function upsert(payload) {
    validate(payload);
    const clearedInPlace =
      payload.meetId === meetId && Number.isFinite(payload.startedAt) && payload.startedAt !== startedAt;
    if (payload.meetId !== meetId || clearedInPlace) reset(payload.meetId);
    title = payload.title || '';
    startedAt = Number.isFinite(payload.startedAt) ? payload.startedAt : now();
    lastUpdateAt = now();
    armIdleTimer();

    let latestChanged = false;
    const before = latestRecord();
    for (const r of payload.records) {
      const prev = records.get(r.id);
      if (prev && prev.speaker === r.speaker && prev.text === r.text && prev.t === r.t) continue;
      const stored = { id: r.id, speaker: r.speaker, text: r.text, t: r.t };
      records.set(r.id, stored);
      emit(stored, false);
    }
    const latest = latestRecord();
    if (latest) {
      for (const r of records.values()) if (r.id < latest.id) finalize(r);
      latestChanged = !before || before.id !== latest.id || payload.records.some((r) => r.id === latest.id);
    }
    if (latest && latestChanged && !finalized.has(latest.id)) {
      clearTimer();
      finalTimer = setTimeout(() => {
        finalTimer = null;
        const current = latestRecord();
        if (current) finalize(current);
      }, finalAfterMs);
    }
  }

  function health() {
    const active = meetId !== null && now() - lastUpdateAt <= activeWindowMs;
    return { ok: true, meetId, active, lastUpdateAt: meetId === null ? null : lastUpdateAt, records: records.size };
  }

  function transcript({ tail, since } = {}) {
    if (meetId === null) return null;
    let list = Array.from(records.values()).sort((a, b) => a.id - b.id);
    if (Number.isFinite(since)) list = list.filter((r) => r.t >= since);
    if (Number.isFinite(tail) && tail >= 0) list = tail === 0 ? [] : list.slice(-tail);
    return core.buildDownload(list, new Date(startedAt)).content;
  }

  function subscribe(fn) {
    subscribers.add(fn);
    return () => subscribers.delete(fn);
  }

  function dispose() {
    clearTimer();
    if (idleTimer !== null) clearTimeout(idleTimer);
    idleTimer = null;
    finishWaiters.clear();
    subscribers.clear();
  }

  return { upsert, health, transcript, subscribe, dispose, getTitle: () => title, subscriberCount: () => subscribers.size, onFinish, finishWaiterCount: () => finishWaiters.size };
}

module.exports = { createStore };
