#!/usr/bin/env node
const core = require('../core.js');
const { createStore } = require('./store.js');
const { startServer, DEFAULT_PORT } = require('./server.js');

const USAGE = [
  'Usage: meet-captions <command> [options]',
  '  serve [--port N]                         start the local service',
  '  read  [--tail N] [--since mm:ss]         print the current transcript',
  '  watch [--raw]                            print new lines as they are final',
  '  wait-finish                              block until the meeting ends, then print a message',
  'All commands accept --port N (default ' + DEFAULT_PORT + ').',
].join('\n');

function parseFlags(args) {
  const flags = {};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--raw') flags.raw = true;
    else if (arg === '--port' || arg === '--tail' || arg === '--since') {
      flags[arg.slice(2)] = args[++i];
    } else {
      throw new Error(`unknown option: ${arg}`);
    }
  }
  return flags;
}

function parseSince(value) {
  const match = /^(\d+):([0-5]\d)$/.exec(value);
  if (!match) throw new Error('--since expects mm:ss, for example 05:30');
  return (Number(match[1]) * 60 + Number(match[2])) * 1000;
}

function formatLine(event) {
  return `[${core.formatTime(event.t)}] ${event.speaker}: ${event.text}\n`;
}

function isConnectionFailure(e) {
  return e && (e.name === 'TypeError' || (e.cause && e.cause.code === 'ECONNREFUSED'));
}

const notRunning = (port) => `The service is not running on port ${port}. Start it with: meet-captions serve\n`;

async function runServe(port, io) {
  const store = createStore();
  let server;
  try {
    server = await startServer({ port, store });
  } catch (e) {
    if (e.code === 'EADDRINUSE') {
      io.err(`Port ${port} is already in use.\n`);
      return 1;
    }
    throw e;
  }
  io.out(`Listening on http://127.0.0.1:${server.port}\n`);
  await new Promise((resolve) => {
    if (io.signal) io.signal.addEventListener('abort', resolve, { once: true });
    process.once('SIGINT', resolve);
  });
  await server.close();
  store.dispose();
  return 0;
}

async function runRead(port, flags, io) {
  const params = new URLSearchParams();
  if (flags.tail !== undefined) params.set('tail', String(Number(flags.tail)));
  if (flags.since !== undefined) params.set('since', String(parseSince(flags.since)));
  let res;
  try {
    res = await fetch(`http://127.0.0.1:${port}/transcript?${params}`);
  } catch (e) {
    if (!isConnectionFailure(e)) throw e;
    io.err(notRunning(port));
    return 1;
  }
  if (res.status === 404) {
    io.err('No meeting received yet. Turn on captions in a Google Meet tab.\n');
    return 1;
  }
  if (!res.ok) {
    io.err(`Service answered ${res.status}.\n`);
    return 1;
  }
  io.out(await res.text());
  return 0;
}

async function runWatch(port, flags, io) {
  let res;
  try {
    res = await fetch(`http://127.0.0.1:${port}/stream`, { signal: io.signal });
  } catch (e) {
    if (e.name === 'AbortError') return 0;
    if (!isConnectionFailure(e)) throw e;
    io.err(notRunning(port));
    return 1;
  }
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for await (const chunk of res.body) {
      buffer += decoder.decode(chunk, { stream: true });
      let end;
      while ((end = buffer.indexOf('\n\n')) !== -1) {
        const block = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (!block.startsWith('data: ')) continue;
        const event = JSON.parse(block.slice(6));
        if (flags.raw || event.final) io.out(formatLine(event));
      }
    }
  } catch (e) {
    if (e.name !== 'AbortError') throw e;
  }
  return 0;
}

async function runWaitFinish(port, io) {
  let res;
  try {
    res = await fetch(`http://127.0.0.1:${port}/wait-finish`, { signal: io.signal });
  } catch (e) {
    if (e.name === 'AbortError') return 0;
    if (!isConnectionFailure(e)) throw e;
    io.err(notRunning(port));
    return 1;
  }
  if (!res.ok) {
    io.err(`Service answered ${res.status}.\n`);
    return 1;
  }
  let text = '';
  try {
    text = (await res.text()).trim();
  } catch (e) {
    if (e.name === 'AbortError') return 0;
  }
  if (!text) {
    io.err('The service stopped before the meeting finished.\n');
    return 1;
  }
  const info = JSON.parse(text);
  const name = info.title || info.meetId;
  io.out(`Meeting finished (${name}, ${info.records} lines). Read it with: meet-captions read\n`);
  return 0;
}

async function run(argv, io) {
  const [command, ...rest] = argv;
  try {
    if (!['serve', 'read', 'watch', 'wait-finish'].includes(command)) {
      io.err(USAGE + '\n');
      return 1;
    }
    const flags = parseFlags(rest);
    const port = flags.port === undefined ? DEFAULT_PORT : Number(flags.port);
    if (command === 'serve') return await runServe(port, io);
    if (command === 'read') return await runRead(port, flags, io);
    if (command === 'wait-finish') return await runWaitFinish(port, io);
    return await runWatch(port, flags, io);
  } catch (e) {
    io.err(`${e.message}\n`);
    return 1;
  }
}

module.exports = { run };

if (require.main === module) {
  const io = {
    out: (s) => process.stdout.write(s),
    err: (s) => process.stderr.write(s),
  };
  run(process.argv.slice(2), io).then((code) => process.exit(code));
}
