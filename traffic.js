'use strict';

/* Daily view totals for the admin page: site views and Rabbit Hole views, split
   by no account / free account / paid account. Only totals are kept: no user
   ids, IP addresses or cookies. Counts are added up in memory and sent to
   Supabase every few seconds through the traffic_add() function, which adds to
   the stored number, so several server instances can count at the same time.
   Table and functions: supabase/migrations/20261225000001_traffic_daily.sql */

const AUDIENCES = Object.freeze(['none', 'free', 'paid']);
const FLUSH_MS = 10 * 1000;
const PAGE_SIZE = 1000; // Supabase returns at most 1000 rows per request
const BOT_RE = /bot\b|crawl|spider|slurp|headless|lighthouse|preview|facebookexternalhit|curl\/|wget|python-|monitor/i;

const emptyCounts = () => ({ none: 0, free: 0, paid: 0, total: 0 });
const isBot = userAgent => !userAgent || BOT_RE.test(userAgent);
const missingSetup = error => Boolean(error) && ['PGRST202', 'PGRST205', '42P01', '42883'].includes(error.code);

function addDays(day, count) {
  return new Date(Date.parse(`${day}T00:00:00Z`) + count * 86400000).toISOString().slice(0, 10);
}

function createTraffic({ supabase, today }) {
  let pending = new Map(); // "day|kind|item|audience" -> views
  let flushing = null;
  let timer = null;
  let warned = false;

  function add(key, views) {
    pending.set(key, (pending.get(key) || 0) + views);
  }

  function schedule() {
    if (timer) return;
    timer = setTimeout(() => { timer = null; flush(); }, FLUSH_MS);
    timer.unref();
  }

  function record(kind, item, audience) {
    if (!supabase || !AUDIENCES.includes(audience)) return;
    add([today(), kind, item, audience].join('|'), 1);
    schedule();
  }

  async function send() {
    if (!supabase || !pending.size) return;
    const batch = pending;
    pending = new Map();
    const rows = [...batch].map(([key, views]) => {
      const [day, kind, item, audience] = key.split('|');
      return { day, kind, item, audience, views };
    });
    let error;
    try {
      ({ error } = await supabase.rpc('traffic_add', { entries: rows }));
    } catch (thrown) {
      error = thrown;
    }
    if (!error) { warned = false; return; }
    // Keep the counts and try again later.
    batch.forEach((views, key) => add(key, views));
    schedule();
    if (!warned) console.warn('[traffic] could not save view counts:', error.message);
    warned = true;
  }

  async function flush() {
    if (flushing) await flushing;
    flushing = send();
    try { await flushing; } finally { flushing = null; }
  }

  async function rowsSince(from) {
    const rows = [];
    for (let start = 0; ; start += PAGE_SIZE) {
      const { data, error } = await supabase
        .from('traffic_daily')
        .select('day,kind,item,audience,views')
        .gte('day', from)
        .order('day').order('kind').order('item').order('audience')
        .range(start, start + PAGE_SIZE - 1);
      if (error) throw error;
      rows.push(...data);
      if (data.length < PAGE_SIZE) return rows;
    }
  }

  async function report(days) {
    if (!supabase) return { ready: false };
    await flush();
    const to = today();
    const from = addDays(to, 1 - days);
    let rows;
    let first;
    try {
      rows = await rowsSince(from);
      const { data, error } = await supabase.from('traffic_daily').select('day').order('day').limit(1);
      if (error) throw error;
      first = data[0] ? data[0].day : null;
    } catch (error) {
      if (missingSetup(error)) return { ready: false };
      throw error;
    }

    const totals = { site: emptyCounts(), article: emptyCounts() };
    const byDay = new Map();
    const byArticle = new Map();
    if (first) {
      for (let day = to; day >= from && day >= first; day = addDays(day, -1)) {
        byDay.set(day, { day, site: emptyCounts(), article: emptyCounts() });
      }
    }
    const count = (target, row) => {
      target[row.audience] += Number(row.views);
      target.total += Number(row.views);
    };
    rows.forEach(row => {
      if (!totals[row.kind]) return;
      count(totals[row.kind], row);
      if (byDay.has(row.day)) count(byDay.get(row.day)[row.kind], row);
      if (row.kind !== 'article') return;
      if (!byArticle.has(row.item)) byArticle.set(row.item, emptyCounts());
      count(byArticle.get(row.item), row);
    });
    return { ready: true, days, from, to, countingSince: first, totals, daily: [...byDay.values()], articles: Object.fromEntries(byArticle) };
  }

  return { record, flush, report };
}

module.exports = { createTraffic, isBot };
