const http = require('node:http');

const DEFAULT_PORT = 47821;
const MAX_BODY_BYTES = 5 * 1024 * 1024;
const EXTENSION_ORIGIN = /^chrome-extension:\/\//;
const KEEPALIVE_MS = 15000;
const LOOPBACK_HOST = /^(127\.0\.0\.1|localhost)(:\d+)?$/;

function startServer({ port = DEFAULT_PORT, store }) {
  const streams = new Set();

  function send(res, status, headers, text) {
    res.writeHead(status, headers);
    res.end(text);
  }

  function sendJson(res, status, value, headers = {}) {
    send(res, status, { 'content-type': 'application/json', ...headers }, JSON.stringify(value));
  }

  function readBody(req) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let size = 0;
      req.on('data', (chunk) => {
        size += chunk.length;
        if (size > MAX_BODY_BYTES) {
          const error = new Error('body too large');
          error.code = 'TOO_LARGE';
          reject(error);
          req.resume();
          return;
        }
        chunks.push(chunk);
      });
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      req.on('error', reject);
    });
  }

  function handleStream(req, res) {
    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
    });
    res.write(': connected\n\n');
    const unsubscribe = store.subscribe((event) => {
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    });
    streams.add(res);
    const cleanup = () => {
      unsubscribe();
      streams.delete(res);
    };
    req.on('close', cleanup);
    res.on('close', cleanup);
  }

  // Held open until the meeting goes quiet. Keepalive newlines stop the
  // client's body timeout from cutting a long meeting short.
  function handleWaitFinish(req, res) {
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-cache' });
    res.flushHeaders();
    const keepalive = setInterval(() => res.write('\n'), KEEPALIVE_MS);
    const cancel = store.onFinish((info) => {
      clearInterval(keepalive);
      res.end(`${JSON.stringify(info)}\n`);
    });
    streams.add(res);
    res.on('close', () => {
      clearInterval(keepalive);
      cancel();
      streams.delete(res);
    });
  }

  async function handleCaptions(req, res, corsHeaders) {
    let raw;
    try {
      raw = await readBody(req);
    } catch (e) {
      sendJson(res, 413, { error: 'body too large' }, { ...corsHeaders, connection: 'close' });
      return;
    }
    let payload;
    try {
      payload = JSON.parse(raw);
    } catch (e) {
      sendJson(res, 400, { error: 'invalid JSON' }, corsHeaders);
      return;
    }
    try {
      store.upsert(payload);
    } catch (e) {
      if (e.code === 'BAD_PAYLOAD') {
        sendJson(res, 400, { error: e.message }, corsHeaders);
        return;
      }
      throw e;
    }
    sendJson(res, 200, { ok: true, records: store.health().records }, corsHeaders);
  }

  const server = http.createServer(async (req, res) => {
    try {
      // A rebound DNS name still reaches us on loopback; its Host gives it away.
      if (!LOOPBACK_HOST.test(req.headers.host || '')) {
        sendJson(res, 403, { error: 'host not allowed' });
        return;
      }
      const url = new URL(req.url, 'http://127.0.0.1');
      const origin = req.headers.origin;
      const corsHeaders = {};
      if (origin) {
        if (!EXTENSION_ORIGIN.test(origin)) {
          sendJson(res, 403, { error: 'origin not allowed' });
          return;
        }
        corsHeaders['access-control-allow-origin'] = origin;
        corsHeaders.vary = 'Origin';
      }

      if (req.method === 'OPTIONS') {
        if (req.headers['access-control-request-private-network']) {
          corsHeaders['access-control-allow-private-network'] = 'true';
        }
        send(res, 204, {
          ...corsHeaders,
          'access-control-allow-methods': 'GET, POST, OPTIONS',
          'access-control-allow-headers': 'content-type',
        });
        return;
      }
      if (req.method === 'GET' && url.pathname === '/health') {
        sendJson(res, 200, store.health(), corsHeaders);
        return;
      }
      if (req.method === 'POST' && url.pathname === '/captions') {
        await handleCaptions(req, res, corsHeaders);
        return;
      }
      if (origin) {
        sendJson(res, 403, { error: 'origin not allowed' });
        return;
      }
      if (req.method === 'GET' && url.pathname === '/transcript') {
        const tail = url.searchParams.has('tail') ? Number(url.searchParams.get('tail')) : undefined;
        const since = url.searchParams.has('since') ? Number(url.searchParams.get('since')) : undefined;
        const text = store.transcript({ tail, since });
        if (text === null) {
          sendJson(res, 404, { error: 'no meeting received yet' });
          return;
        }
        send(res, 200, { 'content-type': 'text/plain; charset=utf-8' }, text);
        return;
      }
      if (req.method === 'GET' && url.pathname === '/wait-finish') {
        handleWaitFinish(req, res);
        return;
      }
      if (req.method === 'GET' && url.pathname === '/stream') {
        handleStream(req, res);
        return;
      }
      sendJson(res, 404, { error: 'not found' });
    } catch (e) {
      sendJson(res, 500, { error: 'internal error' });
    }
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve({
        port: server.address().port,
        close() {
          return new Promise((done) => {
            for (const res of streams) res.end();
            server.close(() => done());
            server.closeAllConnections();
          });
        },
      });
    });
  });
}

module.exports = { startServer, DEFAULT_PORT };
