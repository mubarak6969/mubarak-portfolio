'use strict';
/*
 * Local test rig. NOT part of the deployed site.
 *
 *   node tests/mock-server.js [--api-port 8787] [--site-port 8788] [--real-config]
 *
 * Starts two servers:
 *   - API (default :8787): runs the REAL apps-script/Code.gs against in-memory fakes of
 *     Sheets/Mail/Cache/Properties/Lock (tests/gas-harness.js) and mimics how an Apps
 *     Script web app answers a POST: HTTP 302 to a second URL that returns the JSON.
 *   - Static site (default :8788): serves ./site. Unless --real-config is passed,
 *     /config.js is replaced with a test config that points at the local API.
 *
 * Fault injection (POST /__fault  body {"mode": "..."}), to test the frontend honestly:
 *   none            normal behaviour
 *   unreadable      row IS saved but the response carries no CORS headers (browser cannot read it)
 *   drop-before     connection dropped before anything is saved
 *   drop-after-save connection dropped after the row is saved
 *   html            HTTP 200 HTML error page (like a Google sign-in/error page)
 *   http500         HTTP 500
 *   hang            never answers (timeout path)
 *   wrongref        saves, but answers 'saved' with a reference that does not belong to this request
 *   server-error    answers {status:'error', code:'server_error'} (after saving)
 *
 * Control endpoints (CORS open, local use only): GET /__state, POST /__reset, POST /__fault,
 * POST /__props {"KEY":"value"}.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { createBackend } = require('./gas-harness');

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : def; };
const API_PORT = Number(opt('--api-port', 8787));
const SITE_PORT = Number(opt('--site-port', 8788));
const REAL_CONFIG = args.includes('--real-config');
const SITE_ROOT = process.env.SITE_ROOT || path.join(__dirname, '..', 'site');
const TEST_ROOT = path.join(__dirname, 'browser');

let backend = createBackend({ liveClock: true });
let fault = 'none';
const echo = new Map(); // token -> JSON string, for the second hop of the redirect
let seq = 0;

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' };

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  });
}

function send(res, code, headers, body) {
  res.writeHead(code, headers);
  res.end(body);
}

const api = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (req.method === 'OPTIONS') return send(res, 204, CORS);

  if (url.pathname === '/__state') {
    return send(res, 200, Object.assign({ 'Content-Type': 'application/json' }, CORS),
      JSON.stringify({ rows: backend.rows(), mails: backend.state.mails, fault, errors: backend.state.errors }));
  }
  if (url.pathname === '/__reset') {
    backend = createBackend({ liveClock: true }); fault = 'none'; echo.clear();
    return send(res, 200, Object.assign({ 'Content-Type': 'application/json' }, CORS), '{"ok":true}');
  }
  if (url.pathname === '/__fault') {
    fault = JSON.parse(await readBody(req)).mode || 'none';
    return send(res, 200, Object.assign({ 'Content-Type': 'application/json' }, CORS), JSON.stringify({ fault }));
  }
  if (url.pathname === '/__props') {
    Object.assign(backend.state.props, JSON.parse(await readBody(req)));
    return send(res, 200, Object.assign({ 'Content-Type': 'application/json' }, CORS), '{"ok":true}');
  }

  // Second hop of the Apps Script redirect (script.googleusercontent.com in real life).
  if (url.pathname.startsWith('/echo/')) {
    const body = echo.get(url.pathname.slice(6));
    if (body === undefined) return send(res, 404, CORS, 'gone');
    const headers = { 'Content-Type': 'application/json; charset=utf-8' };
    if (!url.searchParams.has('nocors')) Object.assign(headers, CORS);
    return send(res, 200, headers, body);
  }

  if (url.pathname !== '/exec') return send(res, 404, CORS, 'not found');

  if (req.method === 'GET') {
    return send(res, 200, Object.assign({ 'Content-Type': 'application/json' }, CORS), JSON.stringify(backend.get()));
  }

  const body = await readBody(req);
  if (fault === 'hang') return; // never respond
  if (fault === 'drop-before') return req.socket.destroy();
  if (fault === 'http500') return send(res, 500, Object.assign({ 'Content-Type': 'text/plain' }, CORS), 'Internal Server Error');
  if (fault === 'html') {
    return send(res, 200, Object.assign({ 'Content-Type': 'text/html' }, CORS), '<!doctype html><html><body>Sorry, unable to open the file at this time.</body></html>');
  }

  let result = backend.post(body); // the real Code.gs logic
  if (fault === 'drop-after-save') return req.socket.destroy();
  if (fault === 'server-error') result = { status: 'error', code: 'server_error' };
  if (fault === 'wrongref') result = { status: 'saved', reference: 'ENQ-00000000' };

  const token = String(++seq);
  echo.set(token, JSON.stringify(result));
  const loc = `http://127.0.0.1:${API_PORT}/echo/${token}` + (fault === 'unreadable' ? '?nocors=1' : '');
  return send(res, 302, Object.assign({ Location: loc, 'Content-Type': 'text/html' }, CORS), '');
});

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'application/javascript; charset=utf-8' };
const site = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/') rel = '/index.html';
  if (rel === '/config.js' && !REAL_CONFIG) {
    return send(res, 200, { 'Content-Type': MIME['.js'], 'Cache-Control': 'no-store' },
      `window.ENQUIRY_CONFIG={ENDPOINT_URL:'http://127.0.0.1:${API_PORT}/exec',REQUEST_TIMEOUT_MS:3000,FALLBACK:{phoneDisplay:'+91 00000 00000 (sample)',phoneTel:'',whatsapp:'',email:'office@example.com'}};`);
  }
  let root = SITE_ROOT;
  if (rel.startsWith('/__tests/')) { root = TEST_ROOT; rel = rel.slice(8); } // browser test runner (test rig only)
  const file = path.normalize(path.join(root, rel));
  if (!file.startsWith(root + path.sep) && file !== root) return send(res, 403, {}, 'forbidden');
  fs.readFile(file, (err, data) => {
    if (err) return send(res, 404, {}, 'not found');
    send(res, 200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' }, data);
  });
});

api.listen(API_PORT, '127.0.0.1', () => console.log(`mock API    http://127.0.0.1:${API_PORT}/exec`));
site.listen(SITE_PORT, '127.0.0.1', () => console.log(`static site http://127.0.0.1:${SITE_PORT}/${REAL_CONFIG ? '  (shipped config.js: backend NOT connected)' : '  (test config -> mock API)'}`));
