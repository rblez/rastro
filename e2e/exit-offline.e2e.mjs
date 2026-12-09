/**
 * Real-Chromium check (Playwright) for exit delivery and offline persistence.
 *
 *   npm run build && npm run test:e2e            # uses ./dist
 *   node e2e/exit-offline.e2e.mjs path/to/dist   # any other build
 *
 * Page and receiver live on different origins (localhost:A vs 127.0.0.1:B); the receiver answers
 * `access-control-allow-origin: *` like the Worker example in the README.
 * Needs a Chromium for playwright-core (`npx playwright install chromium`) or CHROMIUM_PATH.
 * Not part of `npm test`.
 */
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium } from 'playwright-core';

const dist = resolve(process.argv[2] || 'dist');
const bundle = readFileSync(resolve(dist, 'rastro.global.js'), 'utf8');

// Test data that must never reach the receiver.
const SECRETS = {
  urlToken: 'E2E-TOKEN-7f3a9c',
  urlFragment: 'E2E-FRAG-91b2',
  phone: '5355512345',
  phoneSpaced: '5551 2345',
  buyer: 'María Rodríguez',
  buyerAscii: 'Rodriguez',
  email: 'maria.rodriguez@correo.cu',
};

const listen = (srv, host) => new Promise((ok) => srv.listen(0, host, () => ok(srv.address().port)));

// ---- receiver (origin B)
const requests = [];
const dropped = []; // attempts that hit the receiver while the "network" was down
let networkDown = false;
const receiver = createServer((req, res) => {
  if (networkDown) { dropped.push({ method: req.method, contentType: req.headers['content-type'] }); req.socket.destroy(); return; }
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type' };
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    let events = [];
    try { events = JSON.parse(body).events ?? []; } catch { /* */ }
    requests.push({ contentType: req.headers['content-type'], raw: body, events, at: Date.now() }); if (process.env.DEBUG) console.error('REQ', req.headers['content-type'], events.map((e) => e.element?.name ?? e.name).join(','));
    res.writeHead(204, cors);
    res.end();
  });
});
const portB = await listen(receiver, '127.0.0.1');
const endpoint = `http://127.0.0.1:${portB}/e`;

// ---- site (origin A)
const page = (label) => `<!doctype html><html><head><meta charset="utf-8">
<title>Pedido de ${SECRETS.buyer}</title>
<script>window.RASTRO_CONFIG = { endpoint: ${JSON.stringify(endpoint)}, appId: 'e2e', flushInterval: 600000, batchSize: 1000, autocapture: { vitals: false } };</script>
<script src="/rastro.global.js"></script></head><body>
<h1>${label}</h1>
<button id="buy" aria-label="Comprar para ${SECRETS.buyer}" title="${SECRETS.buyer}">Enviar a ${SECRETS.buyer} · +53 ${SECRETS.phoneSpaced}</button>
<button data-rastro-name="${label}_cta">Pagar</button>
<a id="call" href="tel:+${SECRETS.phone}">Llamar +${SECRETS.phone}</a>
<a id="mail" href="mailto:${SECRETS.email}?subject=Pedido">${SECRETS.email}</a>
<a id="wa" href="https://wa.me/${SECRETS.phone}?text=Hola">WhatsApp</a>
<a id="next" href="/gracias?token=${SECRETS.urlToken}&utm_campaign=e2e#otp=${SECRETS.urlFragment}">Seguir</a>
<label for="nombre">Nombre de ${SECRETS.buyer}</label><input id="nombre" placeholder="${SECRETS.buyer}">
<select name="comprador"><option>Ana López</option><option>${SECRETS.buyer}</option></select>
</body></html>`;
const site = createServer((req, res) => {
  if (req.url.startsWith('/rastro.global.js')) { res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end(bundle); }
  const label = req.url.includes('offline') ? 'offline' : req.url.includes('reopen') ? 'reopen' : 'online';
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(page(label));
});
const portA = await listen(site, 'localhost');
const pageUrl = (p) => `http://localhost:${portA}/tienda/${p}?token=${SECRETS.urlToken}&utm_source=e2e#access_token=${SECRETS.urlFragment}`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (fn, ms = 5000) => { const t = Date.now(); while (Date.now() - t < ms) { if (fn()) return true; await sleep(50); } return false; };
const all = () => requests.flatMap((r) => r.events);
const names = () => all().map((e) => e.element?.name ?? e.name);

async function interact(p) {
  await p.click('#buy');
  await p.click('[data-rastro-name]');
  for (const id of ['#call', '#mail', '#wa', '#next']) {
    // links: capture the click, don't navigate
    await p.$eval(id, (a) => a.addEventListener('click', (e) => e.preventDefault()));
    await p.click(id);
  }
  await p.fill('#nombre', SECRETS.buyer);
  await p.selectOption('select', { index: 1 });
  await p.evaluate(() => document.body.focus());
  await sleep(1200); // input burst timer
}

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--no-sandbox'] });
const ctx = await browser.newContext();
const result = { dist, pageOrigin: `http://localhost:${portA}`, receiverOrigin: `http://127.0.0.1:${portB}`, steps: {} };
const consoleErrors = [];

// 1) online: interact, close the tab -> beacon
let p = await ctx.newPage();
p.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text()));
await p.goto(pageUrl('online'));
await interact(p);
await p.close({ runBeforeUnload: true });
await waitFor(() => names().includes('online_cta'), 5000);
result.steps.closeOnline = {
  requests: requests.length,
  contentTypes: [...new Set(requests.map((r) => r.contentType))],
  arrived: names().includes('online_cta'),
};

// 2) offline: interact, close the tab -> nothing can arrive
p = await ctx.newPage();
p.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text()));
const r0 = requests.length;
await p.goto(pageUrl('offline')); // load the page, then cut the network
// the beaconed events of step 1 were never confirmed, so this load re-sends them (deduped by id)
await waitFor(() => requests.length > r0, 3000);
result.steps.reloadResent = requests.length - r0;
await sleep(300);
// No network: offline emulation (navigator.onLine=false, requests fail in the page) plus the receiver
// resetting every connection. DevTools emulation is detached while a tab closes, so the reset is what
// guarantees nothing sent during the close (beacon or keepalive fetch) gets through.
await ctx.setOffline(true);
networkDown = true;
const before = requests.length;
result.steps.offline = { navigatorOnLine: await p.evaluate(() => navigator.onLine) };
await interact(p);
await p.close({ runBeforeUnload: true });
await sleep(1500);
result.steps.offline.requestsWhileOffline = requests.length - before;
result.steps.offline.offlineEventsArrived = names().includes('offline_cta');
result.steps.offline.attemptsLostWhileOffline = dropped.length;

// 3) back online, reopen -> stored events arrive
networkDown = false;
await ctx.setOffline(false);
p = await ctx.newPage();
await p.goto(pageUrl('reopen'));
await waitFor(() => names().includes('offline_cta'), 8000);
await sleep(500);
// what is still waiting for a confirmation, excluding the reopened page's own fresh events
const storedAfter = await p.evaluate(() => JSON.parse(localStorage.getItem('rastro:outbox') || '[]').filter((e) => !String(e.url).includes('/tienda/reopen')).length);
result.steps.reopen = { offlineEventsArrived: names().includes('offline_cta'), requestsTotal: requests.length };
await p.close({ runBeforeUnload: true });

// ---- checks
const raw = requests.map((r) => r.raw).join('\n');
const leaks = Object.entries(SECRETS).filter(([, v]) => raw.includes(v) || raw.includes(encodeURIComponent(v))).map(([k]) => k);
const ids = all().map((e) => e.id);
result.events = { total: ids.length, unique: new Set(ids).size, withoutId: ids.filter((x) => !x).length, duplicatesDedupedById: ids.length - new Set(ids).size };
result.leaks = leaks;
result.outboxLeftAfterReopen = storedAfter;
result.sample = all().filter((e) => ['click', 'change', 'page_view'].includes(e.type)).slice(0, 9).map((e) => ({ type: e.type, name: e.name, href: e.element?.href, search: e.props?.search, url: e.url, title: e.title, props: e.type === 'change' ? e.props : undefined }));
result.consoleErrors = consoleErrors;

const pass =
  result.steps.closeOnline.arrived &&
  result.steps.offline.requestsWhileOffline === 0 &&
  !result.steps.offline.offlineEventsArrived &&
  result.steps.reopen.offlineEventsArrived &&
  leaks.length === 0 &&
  result.events.withoutId === 0;
result.pass = pass;
console.log(JSON.stringify(result, null, 2));
await browser.close();
receiver.close();
site.close();
process.exit(pass ? 0 : 1);
