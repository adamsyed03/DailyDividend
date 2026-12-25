'use strict';

// View counting: visitor type, bots, bad input, retry after a failed save, and the admin report.
// Runs the real server.js against an in-memory fake of Supabase.

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const SLUG = 'svatantra-ipo';
const BROWSER = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1';
const people = { 'free-token': 'free-user', 'paid-token': 'paid-user' };
const table = new Map();
let failSaves = false;
let tableExists = true;
let fake, server, base;

const state = { users: {
  'free-user': { userId: 'free-user', email: 'f@test.local', rabbitHoleFreeReads: { '2026-12-01': SLUG } },
  'paid-user': { userId: 'paid-user', email: 'p@test.local', subscriptionStatus: 'active' }
}, votes: {}, companies: {}, prices: {}, settings: {} };

function fakeSupabase(req, res, body) {
  const url = new URL(req.url, 'http://fake');
  const send = (status, json) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(json === undefined ? '' : JSON.stringify(json)); };
  if (url.pathname === '/rest/v1/daily_dividend_state') {
    return send(200, String(req.headers.accept).includes('vnd.pgrst.object') ? { data: state } : [{ data: state }]);
  }
  if (url.pathname === '/auth/v1/user') {
    const id = people[String(req.headers.authorization).replace('Bearer ', '')];
    return id ? send(200, { id, aud: 'authenticated', email: 'x@test.local' }) : send(401, { msg: 'invalid token' });
  }
  if (url.pathname === '/rest/v1/rpc/traffic_add') {
    if (failSaves) return send(500, { code: 'XX000', message: 'down' });
    body.entries.forEach(row => {
      const key = [row.day, row.kind, row.item, row.audience].join('|');
      table.set(key, (table.get(key) || 0) + row.views);
    });
    return send(204);
  }
  if (url.pathname === '/rest/v1/traffic_daily') {
    if (!tableExists) return send(404, { code: 'PGRST205', message: 'no table' });
    const rows = [...table].sort().map(([key, views]) => {
      const [day, kind, item, audience] = key.split('|');
      return { day, kind, item, audience, views };
    });
    const offset = Number(url.searchParams.get('offset') || 0);
    return send(200, rows.slice(offset, offset + Number(url.searchParams.get('limit'))));
  }
  return send(404, { msg: 'no route' });
}

const freePort = () => new Promise(resolve => { const s = http.createServer().listen(0, () => { const { port } = s.address(); s.close(() => resolve(port)); }); });

test.before(async () => {
  fake = http.createServer((req, res) => {
    let raw = '';
    req.on('data', c => { raw += c; });
    req.on('end', () => fakeSupabase(req, res, raw ? JSON.parse(raw) : {}));
  });
  await new Promise(r => fake.listen(0, '127.0.0.1', r));
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, ['server.js'], { cwd: ROOT, stdio: 'ignore', env: {
    ...process.env, PORT: String(port), SUPABASE_URL: `http://127.0.0.1:${fake.address().port}`, SUPABASE_SERVICE_ROLE_KEY: 'test',
    SUPABASE_SECRET_KEY: '', SUPABASE_STATE_ID: 'default', STRIPE_SECRET_KEY: '', TWELVE_DATA_API_KEY: '', ADMIN_PASSWORD: 'test-admin',
    TRAFFIC_COUNT_LOCAL: '1'
  } });
  for (let i = 0; i < 80; i++) {
    try { if ((await fetch(`${base}/healthz`)).ok) return; } catch (_) {}
    await new Promise(r => setTimeout(r, 250));
  }
  throw new Error('server.js did not start');
});
test.after(() => { if (server) server.kill(); if (fake) { fake.close(); fake.closeAllConnections(); } });

const view = (body, headers = {}) => fetch(`${base}/api/views`, {
  method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': BROWSER, ...headers }, body: JSON.stringify(body)
});
let adminToken;
async function report() {
  await new Promise(r => setTimeout(r, 400)); // views are counted after the response is sent
  if (!adminToken) {
    const login = await fetch(`${base}/api/admin/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"password":"test-admin"}' });
    adminToken = (await login.json()).token;
  }
  const res = await fetch(`${base}/api/admin/traffic?days=7`, { headers: { authorization: `Bearer ${adminToken}` } });
  assert.equal(res.status, 200);
  return res.json();
}

test('splits site and article views by no account, free and paid', async () => {
  await view({ kind: 'site' });
  await view({ kind: 'site' });
  await view({ kind: 'site' }, { cookie: 'dd_access_token=free-token' });
  await view({ kind: 'site' }, { cookie: 'dd_access_token=paid-token' });
  await view({ kind: 'article', slug: SLUG });
  await view({ kind: 'article', slug: SLUG }, { cookie: 'dd_access_token=paid-token' });
  const data = await report();
  assert.deepEqual(data.totals.site, { none: 2, free: 1, paid: 1, total: 4 });
  assert.deepEqual(data.totals.article, { none: 1, free: 0, paid: 1, total: 2 });
  assert.equal(data.daily.length, 1);
  const row = data.articles.find(item => item.slug === SLUG);
  assert.equal(row.total, 2);
  assert.equal(row.freeReads, 1);
  assert.equal(data.articles[0].slug, SLUG);
  assert.ok(!/Daily Dividend/.test(row.title));
});

test('ignores bots, other sites, unknown articles and logins it cannot check', async () => {
  const before = (await report()).totals;
  await view({ kind: 'site' }, { 'user-agent': 'Googlebot/2.1' });
  await view({ kind: 'site' }, { 'sec-fetch-site': 'cross-site' });
  await view({ kind: 'article', slug: '../server' });
  await view({ kind: 'article', slug: 'not-real' });
  await view({ kind: 'other' });
  const stale = await view({ kind: 'site' }, { cookie: 'dd_access_token=expired; dd_refresh_token=r' });
  assert.equal(stale.headers.get('set-cookie'), null); // never touches the session
  assert.deepEqual((await report()).totals, before);
});

test('keeps counts when a save fails and stores them later', async () => {
  const before = (await report()).totals.site.none;
  failSaves = true;
  await view({ kind: 'site' });
  assert.equal((await report()).totals.site.none, before);
  failSaves = false;
  assert.equal((await report()).totals.site.none, before + 1);
});

test('says so when the table has not been created, and needs an admin login', async () => {
  tableExists = false;
  const data = await report();
  assert.equal(data.ready, false);
  assert.ok(data.articles.length > 10);
  tableExists = true;
  assert.equal((await fetch(`${base}/api/admin/traffic`)).status, 401);
});
