#!/usr/bin/env node
// Load test for the API (no dependencies). Run against a local API started with RATE_LIMITS=off
// (the request limits would otherwise throttle one machine), with the seed data loaded.
//
//   node scripts/load-test.mjs [--users 50] [--seconds 30] [--api http://localhost:4000/api/v1]
//
// Each virtual user loops over what a patient's browser fetches when booking (hospital page,
// directory, a week of free times) and, as the admin, the 30-day report. Prints throughput,
// errors and p50/p95/p99 latency per endpoint.

const args = Object.fromEntries(
  process.argv.slice(2).reduce((pairs, a, i, all) => {
    if (a.startsWith('--')) pairs.push([a.slice(2), all[i + 1]]);
    return pairs;
  }, []),
);
const API = args.api ?? 'http://localhost:4000/api/v1';
const USERS = Number(args.users ?? 50);
const SECONDS = Number(args.seconds ?? 30);
const SLUG = args.slug ?? 'citycare';

const today = new Date();
const day = (offset) => new Date(today.getTime() + offset * 86_400_000).toISOString().slice(0, 10);

async function json(url, init) {
  const res = await fetch(url, init);
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.json();
}

// Setup: the admin token and a department to ask about.
const login = await json(`${API}/auth/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: 'admin@citycare.test', password: 'DevPassword123!' }),
});
const token = login.accessToken;
const hospital = await json(`${API}/public/hospitals/${SLUG}`);
const directory = await json(`${API}/public/hospitals/${SLUG}/directory`);
const departmentId = directory.departments?.[0]?.id;
if (!departmentId) throw new Error('No department in the seed data');

const endpoints = [
  { name: 'hospital page', url: () => `${API}/public/hospitals/${SLUG}` },
  { name: 'directory', url: () => `${API}/public/hospitals/${SLUG}/directory` },
  {
    name: 'free times (7 days)',
    url: () =>
      `${API}/public/hospitals/${SLUG}/availability?departmentId=${departmentId}&from=${day(1)}&to=${day(7)}`,
  },
  {
    name: 'report (30 days, admin)',
    url: () => `${API}/hospitals/${hospital.id}/reports`,
    headers: { Authorization: `Bearer ${token}` },
    weight: 0.1, // admins open reports far less often than patients look for times
  },
];

const stats = new Map(endpoints.map((e) => [e.name, { times: [], errors: 0, codes: {} }]));
const deadline = Date.now() + SECONDS * 1000;

async function user() {
  while (Date.now() < deadline) {
    for (const e of endpoints) {
      if (e.weight && Math.random() > e.weight) continue;
      const s = stats.get(e.name);
      const start = performance.now();
      try {
        const res = await fetch(e.url(), { headers: e.headers });
        await res.arrayBuffer();
        s.times.push(performance.now() - start);
        if (!res.ok) {
          s.errors += 1;
          s.codes[res.status] = (s.codes[res.status] ?? 0) + 1;
        }
      } catch {
        s.errors += 1;
        s.codes.network = (s.codes.network ?? 0) + 1;
      }
    }
  }
}

const pct = (sorted, p) =>
  sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] ?? 0;
console.log(`Load test: ${USERS} concurrent users for ${SECONDS}s against ${API}\n`);
const started = performance.now();
await Promise.all(Array.from({ length: USERS }, user));
const elapsed = (performance.now() - started) / 1000;

let total = 0;
let errors = 0;
const rows = [];
for (const [name, s] of stats) {
  const sorted = [...s.times].sort((a, b) => a - b);
  total += sorted.length;
  errors += s.errors;
  rows.push({
    endpoint: name,
    requests: sorted.length,
    'req/s': +(sorted.length / elapsed).toFixed(1),
    'p50 ms': Math.round(pct(sorted, 50)),
    'p95 ms': Math.round(pct(sorted, 95)),
    'p99 ms': Math.round(pct(sorted, 99)),
    errors: s.errors ? `${s.errors} ${JSON.stringify(s.codes)}` : 0,
  });
}
console.table(rows);
console.log(
  `\nTotal: ${total} requests in ${elapsed.toFixed(1)}s (${(total / elapsed).toFixed(1)} req/s), ${errors} errors`,
);
process.exit(errors > 0 ? 1 : 0);
