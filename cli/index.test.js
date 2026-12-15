const test = require('node:test');
const assert = require('node:assert');
const { createStore } = require('./store.js');
const { startServer } = require('./server.js');
const { run } = require('./index.js');

const EXT = 'chrome-extension://abcdefghijklmnop';
const rec = (id, text) => ({ id, speaker: 'Ann', text, t: id * 1000 });

function makeIo() {
  const out = [];
  const err = [];
  return { out: (s) => out.push(s), err: (s) => err.push(s), outText: () => out.join(''), errText: () => err.join('') };
}

async function withServer(fn, storeOpts) {
  const store = createStore(storeOpts);
  const server = await startServer({ port: 0, store });
  const push = (records) =>
    fetch(`http://127.0.0.1:${server.port}/captions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: EXT },
      body: JSON.stringify({ meetId: 'm1', title: 'T', startedAt: 0, records }),
    });
  try {
    await fn({ port: String(server.port), push });
  } finally {
    await server.close();
    store.dispose();
  }
}

test('read prints the transcript and exits 0', () =>
  withServer(async ({ port, push }) => {
    await push([rec(1, 'one'), rec(2, 'two')]);
    const io = makeIo();
    const code = await run(['read', '--port', port], io);
    assert.strictEqual(code, 0);
    assert.match(io.outText(), /Ann: one/);
    assert.match(io.outText(), /Ann: two/);
  }));

test('read --tail 1 prints only the last record', () =>
  withServer(async ({ port, push }) => {
    await push([rec(1, 'one'), rec(2, 'two')]);
    const io = makeIo();
    await run(['read', '--tail', '1', '--port', port], io);
    assert.doesNotMatch(io.outText(), /one/);
    assert.match(io.outText(), /two/);
  }));

test('read --since mm:ss filters by meeting clock', () =>
  withServer(async ({ port, push }) => {
    await push([rec(1, 'one'), rec(2, 'two')]);
    const io = makeIo();
    await run(['read', '--since', '00:02', '--port', port], io);
    assert.doesNotMatch(io.outText(), /one/);
    assert.match(io.outText(), /two/);
  }));

test('read with no meeting exits non-zero with a message', () =>
  withServer(async ({ port }) => {
    const io = makeIo();
    const code = await run(['read', '--port', port], io);
    assert.notStrictEqual(code, 0);
    assert.match(io.errText(), /no meeting/i);
    assert.strictEqual(io.outText(), '');
  }));

test('read against a closed port says the service is not running', async () => {
  const io = makeIo();
  const code = await run(['read', '--port', '1'], io);
  assert.notStrictEqual(code, 0);
  assert.match(io.errText(), /not running/i);
});

async function watchWith(args, pushes) {
  let result;
  await withServer(async ({ port, push }) => {
    const io = makeIo();
    const controller = new AbortController();
    const done = run(['watch', ...args, '--port', port], { ...io, signal: controller.signal });
    await new Promise((r) => setTimeout(r, 100));
    for (const records of pushes) {
      await push(records);
      await new Promise((r) => setTimeout(r, 30));
    }
    await new Promise((r) => setTimeout(r, 150));
    controller.abort();
    const code = await done;
    result = { code, text: io.outText() };
  }, { finalAfterMs: 60 });
  return result;
}

test('watch prints a line only once it is final', async () => {
  const { code, text } = await watchWith([], [[rec(1, 'hel')], [rec(1, 'hello')], [rec(2, 'next')]]);
  assert.strictEqual(code, 0);
  assert.match(text, /\[00:01\] Ann: hello/);
  assert.doesNotMatch(text, /Ann: hel\n/);
  assert.match(text, /Ann: next/);
});

test('watch --raw prints every update', async () => {
  const { text } = await watchWith(['--raw'], [[rec(1, 'hel')], [rec(1, 'hello')]]);
  assert.match(text, /Ann: hel\n/);
  assert.match(text, /Ann: hello\n/);
});

test('serve on a taken port exits non-zero naming the port', () =>
  withServer(async ({ port }) => {
    const io = makeIo();
    const code = await run(['serve', '--port', port], io);
    assert.notStrictEqual(code, 0);
    assert.match(io.errText(), new RegExp(port));
  }));

test('an unknown command prints usage and exits non-zero', async () => {
  const io = makeIo();
  const code = await run(['bogus'], io);
  assert.notStrictEqual(code, 0);
  assert.match(io.errText(), /usage/i);
});

test('wait-finish prints a message when the meeting ends and exits 0', async () => {
  const io = makeIo();
  let code;
  await withServer(async ({ port, push }) => {
    await push([rec(1, 'one'), rec(2, 'two')]);
    code = await run(['wait-finish', '--port', port], io);
  }, { activeWindowMs: 40, finalAfterMs: 10 });
  assert.strictEqual(code, 0);
  assert.match(io.outText(), /finished/i);
  assert.match(io.outText(), /2 lines/);
  assert.match(io.outText(), /meet-captions read/);
});

test('wait-finish against a closed port says the service is not running', async () => {
  const io = makeIo();
  const code = await run(['wait-finish', '--port', '1'], io);
  assert.notStrictEqual(code, 0);
  assert.match(io.errText(), /not running/i);
});

test('wait-finish exits non-zero when the service stops before the meeting ends', async () => {
  const io = makeIo();
  const store = createStore({ activeWindowMs: 60000 });
  const server = await startServer({ port: 0, store });
  const done = run(['wait-finish', '--port', String(server.port)], io);
  await new Promise((r) => setTimeout(r, 100));
  await server.close();
  store.dispose();
  const code = await done;
  assert.notStrictEqual(code, 0);
  assert.match(io.errText(), /stopped/i);
});
