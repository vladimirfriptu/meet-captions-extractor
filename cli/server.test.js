const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const { createStore } = require('./store.js');
const { startServer } = require('./server.js');

const EXT = 'chrome-extension://abcdefghijklmnop';
const body = (records) => JSON.stringify({ meetId: 'm1', title: 'T', startedAt: 0, records });
const rec = (id, text) => ({ id, speaker: 'Ann', text, t: id * 1000 });

async function withServer(fn, storeOpts = {}) {
  const store = createStore(storeOpts);
  const server = await startServer({ port: 0, store });
  const base = `http://127.0.0.1:${server.port}`;
  try {
    await fn({ base, store, server });
  } finally {
    await server.close();
    store.dispose();
  }
}

const post = (base, payload, origin = EXT) =>
  fetch(`${base}/captions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin },
    body: payload,
  });

test('health before any push', () =>
  withServer(async ({ base }) => {
    const res = await fetch(`${base}/health`);
    assert.strictEqual(res.status, 200);
    const json = await res.json();
    assert.strictEqual(json.ok, true);
    assert.strictEqual(json.meetId, null);
    assert.strictEqual(json.active, false);
    assert.strictEqual(json.records, 0);
  }));

test('push then read the transcript, with tail', () =>
  withServer(async ({ base }) => {
    const res = await post(base, body([rec(1, 'one'), rec(2, 'two')]));
    assert.strictEqual(res.status, 200);
    const full = await fetch(`${base}/transcript`);
    assert.match(full.headers.get('content-type'), /text\/plain/);
    const text = await full.text();
    assert.match(text, /one/);
    assert.match(text, /two/);
    const tail = await (await fetch(`${base}/transcript?tail=1`)).text();
    assert.doesNotMatch(tail, /one/);
    assert.match(tail, /two/);
  }));

test('transcript is 404 before any meeting', () =>
  withServer(async ({ base }) => {
    const res = await fetch(`${base}/transcript`);
    assert.strictEqual(res.status, 404);
  }));

test('a web page origin is rejected with 403 and the store stays empty', () =>
  withServer(async ({ base, store }) => {
    const res = await post(base, body([rec(1, 'x')]), 'https://evil.example');
    assert.strictEqual(res.status, 403);
    assert.strictEqual(store.health().records, 0);
    const health = await fetch(`${base}/health`, { headers: { origin: 'https://evil.example' } });
    assert.strictEqual(health.status, 403);
  }));

test('an extension origin gets CORS headers and preflight succeeds', () =>
  withServer(async ({ base }) => {
    const res = await post(base, body([rec(1, 'x')]));
    assert.strictEqual(res.headers.get('access-control-allow-origin'), EXT);
    const pre = await fetch(`${base}/captions`, {
      method: 'OPTIONS',
      headers: {
        origin: EXT,
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'content-type',
      },
    });
    assert.strictEqual(pre.status, 204);
    assert.match(pre.headers.get('access-control-allow-headers'), /content-type/i);
    assert.strictEqual(pre.headers.get('access-control-allow-origin'), EXT);
  }));

test('agent GET without Origin carries no CORS headers', () =>
  withServer(async ({ base }) => {
    const res = await fetch(`${base}/health`);
    assert.strictEqual(res.headers.get('access-control-allow-origin'), null);
  }));

test('malformed JSON is 400', () =>
  withServer(async ({ base, store }) => {
    const res = await post(base, '{nope');
    assert.strictEqual(res.status, 400);
    assert.strictEqual(store.health().records, 0);
  }));

test('invalid payload shape is 400', () =>
  withServer(async ({ base }) => {
    const res = await post(base, JSON.stringify({ meetId: 'm1', records: 'x' }));
    assert.strictEqual(res.status, 400);
  }));

test('a body over 5 MB is 413 and the store is unchanged', () =>
  withServer(async ({ base, store }) => {
    const huge = body([rec(1, 'x'.repeat(5 * 1024 * 1024 + 10))]);
    let status;
    try {
      status = (await post(base, huge)).status;
    } catch (e) {
      status = 413;
    }
    assert.strictEqual(status, 413);
    assert.strictEqual(store.health().records, 0);
  }));

test('unknown path is 404', () =>
  withServer(async ({ base }) => {
    const res = await fetch(`${base}/nope`);
    assert.strictEqual(res.status, 404);
  }));

function openStream(base) {
  return new Promise((resolve, reject) => {
    const req = http.get(`${base}/stream`, (res) => {
      const chunks = [];
      res.setEncoding('utf8');
      res.on('data', (c) => chunks.push(c));
      resolve({ req, res, text: () => chunks.join('') });
    });
    req.on('error', reject);
  });
}

test('stream delivers new records as SSE data lines and cleans up on disconnect', () =>
  withServer(async ({ base, store }) => {
    const stream = await openStream(base);
    assert.strictEqual(stream.res.headers['content-type'], 'text/event-stream');
    await post(base, body([rec(1, 'live')]));
    await new Promise((r) => setTimeout(r, 50));
    assert.match(stream.text(), /data: .*"text":"live"/);
    stream.req.destroy();
    await new Promise((r) => setTimeout(r, 50));
    store.upsert({ meetId: 'm1', title: 'T', startedAt: 0, records: [rec(2, 'later')] });
    assert.doesNotMatch(stream.text(), /later/);
    assert.strictEqual(store.subscriberCount(), 0);
  }));

test('stream does not replay records that existed before it connected', () =>
  withServer(async ({ base }) => {
    await post(base, body([rec(1, 'before')]));
    const stream = await openStream(base);
    await new Promise((r) => setTimeout(r, 50));
    assert.doesNotMatch(stream.text(), /before/);
    stream.req.destroy();
  }));

test('a second server on the same port rejects with EADDRINUSE', async () => {
  const store = createStore();
  const first = await startServer({ port: 0, store });
  try {
    await assert.rejects(
      startServer({ port: first.port, store }),
      (e) => e.code === 'EADDRINUSE'
    );
  } finally {
    await first.close();
    store.dispose();
  }
});

function rawGet(port, path, host) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, headers: { host } }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode));
    });
    req.on('error', reject);
    req.end();
  });
}

test('a rebound Host header is rejected with 403, localhost hosts are accepted', () =>
  withServer(async ({ server, store }) => {
    store.upsert({ meetId: 'm1', title: 'T', startedAt: 0, records: [rec(1, 'secret')] });
    assert.strictEqual(await rawGet(server.port, '/transcript', `attacker.example:${server.port}`), 403);
    assert.strictEqual(await rawGet(server.port, '/transcript', `127.0.0.1:${server.port}`), 200);
    assert.strictEqual(await rawGet(server.port, '/transcript', `localhost:${server.port}`), 200);
  }));

test('captions reply reports the stored record count', () =>
  withServer(async ({ base }) => {
    const res = await post(base, body([rec(1, 'a'), rec(2, 'b')]));
    const json = await res.json();
    assert.strictEqual(json.records, 2);
  }));

test('preflight allows private network access', () =>
  withServer(async ({ base }) => {
    const pre = await fetch(`${base}/captions`, {
      method: 'OPTIONS',
      headers: { origin: EXT, 'access-control-request-private-network': 'true' },
    });
    assert.strictEqual(pre.headers.get('access-control-allow-private-network'), 'true');
  }));

test('wait-finish answers once the meeting goes quiet', () =>
  withServer(async ({ base }) => {
    await post(base, body([rec(1, 'x')]));
    const started = Date.now();
    const res = await fetch(`${base}/wait-finish`);
    const json = JSON.parse((await res.text()).trim());
    assert.deepStrictEqual(json, { meetId: 'm1', title: 'T', records: 1 });
    assert.ok(Date.now() - started >= 30);
  }, { activeWindowMs: 40, finalAfterMs: 10 }));

test('wait-finish rejects a web page origin', () =>
  withServer(async ({ base }) => {
    const res = await fetch(`${base}/wait-finish`, { headers: { origin: 'https://evil.example' } });
    assert.strictEqual(res.status, 403);
  }));

test('a wait-finish client that disconnects is forgotten', () =>
  withServer(async ({ base, store }) => {
    const req = http.get(`${base}/wait-finish`);
    req.on('error', () => {});
    await new Promise((r) => setTimeout(r, 50));
    assert.strictEqual(store.finishWaiterCount(), 1);
    req.destroy();
    await new Promise((r) => setTimeout(r, 50));
    assert.strictEqual(store.finishWaiterCount(), 0);
  }));
