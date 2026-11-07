const test = require('node:test');
const assert = require('node:assert');
const { createRelay } = require('./relay.js');

function makeSession(records) {
  return { meetId: 'abc-defg-hij', title: 'Standup', t0: 1000, records };
}

const A = { id: 1, speaker: 'Ann', text: 'hello', t: 0 };
const B = { id: 2, speaker: 'Bob', text: 'hi', t: 500 };

test('buildPayload returns null while the service is not alive', () => {
  const relay = createRelay();
  assert.strictEqual(relay.buildPayload(makeSession([A])), null);
});

test('first payload carries every record and session metadata', () => {
  const relay = createRelay();
  relay.setAlive(true);
  const payload = relay.buildPayload(makeSession([A, B]));
  assert.deepStrictEqual(payload, {
    meetId: 'abc-defg-hij',
    title: 'Standup',
    startedAt: 1000,
    records: [A, B],
  });
});

test('second payload without changes is null', () => {
  const relay = createRelay();
  relay.setAlive(true);
  relay.buildPayload(makeSession([A]));
  assert.strictEqual(relay.buildPayload(makeSession([A])), null);
});

test('an edited record is the only one resent', () => {
  const relay = createRelay();
  relay.setAlive(true);
  relay.buildPayload(makeSession([A, B]));
  const edited = { ...B, text: 'hi there' };
  const payload = relay.buildPayload(makeSession([A, edited]));
  assert.deepStrictEqual(payload.records, [edited]);
});

test('a new record is sent on its own', () => {
  const relay = createRelay();
  relay.setAlive(true);
  relay.buildPayload(makeSession([A]));
  const payload = relay.buildPayload(makeSession([A, B]));
  assert.deepStrictEqual(payload.records, [B]);
});

test('losing and regaining the service resends the whole session', () => {
  const relay = createRelay();
  relay.setAlive(true);
  relay.buildPayload(makeSession([A, B]));
  relay.setAlive(false);
  assert.strictEqual(relay.isAlive(), false);
  relay.setAlive(true);
  const payload = relay.buildPayload(makeSession([A, B]));
  assert.deepStrictEqual(payload.records, [A, B]);
});

test('a different meetId resends the whole session', () => {
  const relay = createRelay();
  relay.setAlive(true);
  relay.buildPayload(makeSession([A]));
  const next = { meetId: 'xyz-wxyz-abc', title: 'Other', t0: 2000, records: [A] };
  const payload = relay.buildPayload(next);
  assert.deepStrictEqual(payload.records, [A]);
  assert.strictEqual(payload.meetId, 'xyz-wxyz-abc');
});

test('acknowledge with a mismatched stored count makes the next payload full', () => {
  const relay = createRelay();
  relay.setAlive(true);
  const session = makeSession([A, B]);
  relay.buildPayload(session);
  relay.acknowledge(1, 2);
  assert.strictEqual(relay.isAlive(), true);
  assert.deepStrictEqual(relay.buildPayload(session).records, [A, B]);
});

test('acknowledge with a matching count keeps deltas', () => {
  const relay = createRelay();
  relay.setAlive(true);
  const session = makeSession([A, B]);
  relay.buildPayload(session);
  relay.acknowledge(2, 2);
  assert.strictEqual(relay.buildPayload(session), null);
});

test('clearing the session (new t0, ids restart) resends everything', () => {
  const relay = createRelay();
  relay.setAlive(true);
  relay.buildPayload(makeSession([A, B]));
  const cleared = { meetId: 'abc-defg-hij', title: 'Standup', t0: 9000, records: [A] };
  const payload = relay.buildPayload(cleared);
  assert.deepStrictEqual(payload.records, [A]);
  assert.strictEqual(payload.startedAt, 9000);
});
