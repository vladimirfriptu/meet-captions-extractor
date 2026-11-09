const test = require('node:test');
const assert = require('node:assert');
const { createStore } = require('./store.js');

function makeClock(start = 0) {
  let now = start;
  return { now: () => now, advance: (ms) => { now += ms; } };
}

const payload = (meetId, records) => ({ meetId, title: 'T', startedAt: 1000, records });
const rec = (id, text, t = id * 1000, speaker = 'Ann') => ({ id, speaker, text, t });

function newStore(opts = {}) {
  const clock = makeClock();
  const store = createStore({ now: clock.now, finalAfterMs: 20, activeWindowMs: 30000, ...opts });
  return { store, clock };
}

test('transcript is null before any meeting arrives', () => {
  const { store } = newStore();
  assert.strictEqual(store.transcript({}), null);
  store.dispose();
});

test('upsert by id replaces text instead of duplicating the record', () => {
  const { store } = newStore();
  store.upsert(payload('m1', [rec(1, 'hel')]));
  store.upsert(payload('m1', [rec(1, 'hello')]));
  const text = store.transcript({});
  assert.strictEqual(store.health().records, 1);
  assert.match(text, /Ann: hello/);
  assert.doesNotMatch(text, /Ann: hel\n/);
  store.dispose();
});

test('a different meetId replaces the stored transcript', () => {
  const { store } = newStore();
  store.upsert(payload('m1', [rec(1, 'old')]));
  store.upsert(payload('m2', [rec(1, 'new')]));
  const text = store.transcript({});
  assert.match(text, /new/);
  assert.doesNotMatch(text, /old/);
  assert.strictEqual(store.health().meetId, 'm2');
  store.dispose();
});

test('health.active turns false after the active window', () => {
  const { store, clock } = newStore();
  store.upsert(payload('m1', [rec(1, 'x')]));
  assert.strictEqual(store.health().active, true);
  clock.advance(30001);
  const health = store.health();
  assert.strictEqual(health.active, false);
  assert.strictEqual(health.records, 1);
  store.dispose();
});

test('tail and since narrow the transcript', () => {
  const { store } = newStore();
  store.upsert(payload('m1', [rec(1, 'one'), rec(2, 'two'), rec(3, 'three')]));
  const tail = store.transcript({ tail: 2 });
  assert.doesNotMatch(tail, /one/);
  assert.match(tail, /two/);
  assert.match(tail, /three/);
  const since = store.transcript({ since: 2000 });
  assert.doesNotMatch(since, /one/);
  assert.match(since, /two/);
  store.dispose();
});

test('subscribers get updates and a final event for the older record', () => {
  const { store } = newStore({ finalAfterMs: 100000 });
  const events = [];
  store.subscribe((e) => events.push(e));
  store.upsert(payload('m1', [rec(1, 'a')]));
  store.upsert(payload('m1', [rec(1, 'ab'), rec(2, 'b')]));
  const finals = events.filter((e) => e.final).map((e) => e.id);
  assert.deepStrictEqual(finals, [1]);
  assert.ok(events.some((e) => !e.final && e.id === 1 && e.text === 'ab'));
  assert.ok(events.some((e) => !e.final && e.id === 2));
  store.dispose();
});

test('the last record becomes final after finalAfterMs without edits', async () => {
  const { store } = newStore({ finalAfterMs: 20 });
  const events = [];
  store.subscribe((e) => events.push(e));
  store.upsert(payload('m1', [rec(1, 'a')]));
  await new Promise((r) => setTimeout(r, 80));
  assert.deepStrictEqual(events.filter((e) => e.final).map((e) => e.id), [1]);
  store.dispose();
});

test('an edit resets the final timer and a record is final only once', async () => {
  const { store } = newStore({ finalAfterMs: 60 });
  const events = [];
  store.subscribe((e) => events.push(e));
  store.upsert(payload('m1', [rec(1, 'a')]));
  await new Promise((r) => setTimeout(r, 30));
  store.upsert(payload('m1', [rec(1, 'ab')]));
  await new Promise((r) => setTimeout(r, 40));
  assert.strictEqual(events.filter((e) => e.final).length, 0);
  await new Promise((r) => setTimeout(r, 80));
  assert.strictEqual(events.filter((e) => e.final).length, 1);
  store.dispose();
});

test('a new meeting emits no events for the old records', () => {
  const { store } = newStore({ finalAfterMs: 100000 });
  store.upsert(payload('m1', [rec(1, 'old')]));
  const events = [];
  store.subscribe((e) => events.push(e));
  store.upsert(payload('m2', [rec(1, 'new')]));
  assert.ok(events.every((e) => e.text === 'new'));
  store.dispose();
});

test('unsubscribe stops events', () => {
  const { store } = newStore();
  const events = [];
  const off = store.subscribe((e) => events.push(e));
  off();
  store.upsert(payload('m1', [rec(1, 'x')]));
  assert.strictEqual(events.length, 0);
  store.dispose();
});

test('invalid payloads throw BAD_PAYLOAD and leave the store unchanged', () => {
  const { store } = newStore();
  store.upsert(payload('m1', [rec(1, 'keep')]));
  for (const bad of [null, {}, { meetId: 'm1', records: 'x' }, payload('m1', [{ id: 'x' }])]) {
    assert.throws(() => store.upsert(bad), (e) => e.code === 'BAD_PAYLOAD');
  }
  assert.strictEqual(store.health().records, 1);
  store.dispose();
});

test('same meetId with a new startedAt (transcript cleared) drops old records', () => {
  const { store } = newStore();
  store.upsert({ meetId: 'm1', title: 'T', startedAt: 1000, records: [rec(1, 'old'), rec(2, 'older')] });
  store.upsert({ meetId: 'm1', title: 'T', startedAt: 5000, records: [rec(1, 'fresh')] });
  const text = store.transcript({});
  assert.match(text, /fresh/);
  assert.doesNotMatch(text, /old/);
  assert.strictEqual(store.health().records, 1);
  store.dispose();
});

test('onFinish fires once after the active window passes without pushes', async () => {
  const store = createStore({ activeWindowMs: 40, finalAfterMs: 10 });
  let calls = 0;
  let info = null;
  store.onFinish((i) => { calls += 1; info = i; });
  store.upsert(payload('m1', [rec(1, 'x')]));
  await new Promise((r) => setTimeout(r, 25));
  assert.strictEqual(calls, 0);
  await new Promise((r) => setTimeout(r, 80));
  assert.strictEqual(calls, 1);
  assert.deepStrictEqual(info, { meetId: 'm1', title: 'T', records: 1 });
  store.dispose();
});

test('a push inside the window postpones the finish', async () => {
  const store = createStore({ activeWindowMs: 50, finalAfterMs: 10 });
  let calls = 0;
  store.onFinish(() => { calls += 1; });
  store.upsert(payload('m1', [rec(1, 'a')]));
  await new Promise((r) => setTimeout(r, 30));
  store.upsert(payload('m1', [rec(1, 'ab')]));
  await new Promise((r) => setTimeout(r, 30));
  assert.strictEqual(calls, 0);
  await new Promise((r) => setTimeout(r, 80));
  assert.strictEqual(calls, 1);
  store.dispose();
});

test('onFinish answers at once when the stored meeting is already inactive', () => {
  const { store, clock } = newStore();
  store.upsert(payload('m1', [rec(1, 'x')]));
  clock.advance(30001);
  let info = null;
  store.onFinish((i) => { info = i; });
  assert.strictEqual(info.meetId, 'm1');
  store.dispose();
});

test('onFinish waits for a meeting when none was received yet', async () => {
  const store = createStore({ activeWindowMs: 30, finalAfterMs: 10 });
  let calls = 0;
  store.onFinish(() => { calls += 1; });
  await new Promise((r) => setTimeout(r, 50));
  assert.strictEqual(calls, 0);
  store.upsert(payload('m1', [rec(1, 'x')]));
  await new Promise((r) => setTimeout(r, 80));
  assert.strictEqual(calls, 1);
  store.dispose();
});

test('a cancelled onFinish never fires', async () => {
  const store = createStore({ activeWindowMs: 20, finalAfterMs: 10 });
  let calls = 0;
  const cancel = store.onFinish(() => { calls += 1; });
  cancel();
  store.upsert(payload('m1', [rec(1, 'x')]));
  await new Promise((r) => setTimeout(r, 60));
  assert.strictEqual(calls, 0);
  store.dispose();
});
