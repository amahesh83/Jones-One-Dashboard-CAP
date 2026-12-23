// Load test for AUD-24: several browser sessions at once, going round Home, Invoiced and Compare. It makes the
// requests the screens make, because it drives the screens. Each session has chosen all companies, which is the
// heaviest choice, and opens Home afresh at the start of every round.
//
// Local, synthetic data:  node e2e/server.js        then, in a second terminal:  node scripts/load-test.js
// A deployed app, only in a test window the owner has agreed:
//   node scripts/load-test.js --base https://<router> --agreed-window --app jod-srv,<router app>
// There a browser window opens for the tester to sign in. The session stays in memory and is never written
// to disk or printed. Every read leaves an audit record.
//
// Every session uses that one sign-in, so a result is "20 sessions of one user", never "20 users". It hides:
//   - twenty separate sign-ins, sessions and tokens in the router;
//   - checking twenty different tokens (CAP remembers one it has checked);
//   - different companies and roles, so twenty different questions to the database instead of the same one;
//   - twenty names in the audit trail.
// All the browsers run on one computer, so a slow one can look like a slow app.
/* global setTimeout, setInterval, clearInterval */
import { execFile } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { parseArgs, promisify } from 'node:util';

export const LIMITS = { slowMs: 5000, memoryPercent: 80, windowMs: 60_000, checkMs: 15_000, cfMs: 10_000 };
export const PASS = { p95Ms: 3000 };
export const PAGES = ['/', '/#/report/invoiced', '/#/compare'];
// The screen keeps the chosen companies here (app/dashboard/scope-storage.js). Without a choice it reads no figures.
export const SCOPE = ['jod-scope-v1', JSON.stringify({ companies: 'all', from: '', to: '', currency: 'company' })];

// 424 is the app saying a figure is not published: an answer. Otherwise only data is one: a redirect is a fault,
// and so is a web page, which is how the router answers a lapsed sign-in (with status 200).
export const isFailure = (status, type = '') => status !== 424
  && (!((status >= 200 && status < 300) || status === 304) || type.includes('text/html'));

// What may be printed: where a request went without the brackets and the query, which hold company codes.
export const where = (url) => new URL(url).pathname.split(/\(|%28/)[0];
export const plain = (error) => String(error?.message ?? error).split('\n')[0].replace(/https?:\/\/\S+/g, '(address)');

export function percentile(values, p) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)];
}

// Why the test has to stop now, or null. `samples` are finished requests: { at, ms }.
export function stopReason({ samples, failures, memoryPercent = 0, restarted = false }, now) {
  if (failures.length) return `a request failed: ${failures[0]}`;
  if (restarted) return 'the app restarted or is not running';
  if (memoryPercent >= LIMITS.memoryPercent) return `memory reached ${memoryPercent}% of what the app has`;
  const recent = samples.filter((sample) => now - sample.at <= LIMITS.windowMs).map((sample) => sample.ms);
  if (recent.length >= 20 && percentile(recent, 95) > LIMITS.slowMs) {
    return `5% of the last minute's responses took over ${LIMITS.slowMs / 1000} s`;
  }
  return null;
}

// The instance lines of `cf app <name>`: state, start time, memory in use and the share of the instance's memory.
export function readAppStats(text) {
  const units = { K: 1 / 1024, M: 1, G: 1024 };
  return [...String(text).matchAll(/^#(\d+)\s+(\S+)\s+(\S+)\s+\S+\s+([\d.]+)([KMG]) of ([\d.]+)([KMG])/gm)]
    .map(([, index, state, since, used, unit, has, hasUnit]) => ({
      index: Number(index), state, since, memoryMb: Math.round(Number(used) * units[unit]),
      memoryPercent: Math.round((100 * Number(used) * units[unit]) / (Number(has) * units[hasUnit])),
    }));
}

export const cfApp = async (app, command = ['cf'], timeoutMs = LIMITS.cfMs) =>
  (await promisify(execFile)(command[0], [...command.slice(1), 'app', app], { timeout: timeoutMs })).stdout;

// Watches the apps for the whole run against one baseline, so that a restart between two steps is seen too.
export function createMonitor(apps, read = cfApp) {
  const state = { memoryPercent: 0, restarted: false, peakMb: {}, since: null };
  const check = async () => {
    const instances = [];
    for (const app of apps) {
      const found = readAppStats(await read(app));
      if (!found.length) throw new Error(`no instance of ${app} in the answer`);
      instances.push(...found.map((instance) => ({ ...instance, app })));
    }
    if (!instances.length) return;
    state.memoryPercent = Math.max(...instances.map((instance) => instance.memoryPercent));
    for (const { app, memoryMb } of instances) state.peakMb[app] = Math.max(state.peakMb[app] ?? 0, memoryMb);
    const since = instances.map((instance) => instance.since).join();
    state.since ??= since;
    state.restarted ||= state.since !== since || instances.some((instance) => instance.state !== 'running');
  };
  return { state, check };
}

export const isLocal = (base) => ['localhost', '127.0.0.1', '[::1]'].includes(new URL(base).hostname);

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const seconds = (ms) => `${(ms / 1000).toFixed(2)} s`;

// Waits, but not past a stop.
async function pause(run, ms) {
  const end = Date.now() + ms;
  while (!run.stopped && Date.now() < end) await sleep(Math.min(100, end - Date.now()));
}

// Waits until the page has had no data request in flight for half a second.
async function settle(run, state, limitMs = 30_000) {
  const end = Date.now() + limitMs;
  let quietSince = Date.now();
  while (!run.stopped && Date.now() < end) {
    await sleep(100);
    if (state.pending) quietSince = Date.now();
    else if (Date.now() - quietSince >= 500) return true;
  }
  return false;
}

function watch(page, run) {
  const state = { pending: 0, asked: 0 };
  const started = new Map();
  const data = (request) => request.url().includes('/odata/');
  const done = (request) => {
    if (!data(request)) return null;
    state.pending -= 1;
    const at = started.get(request);
    started.delete(request);
    return at;
  };
  page.on('request', (request) => {
    if (!data(request)) return;
    state.pending += 1;
    state.asked += 1;
    started.set(request, Date.now());
  });
  page.on('requestfinished', async (request) => {
    const at = done(request);
    if (!at) return;
    const ms = Date.now() - at;
    const response = await request.response().catch(() => null);
    if (run.stopped) return;
    const status = response?.status() ?? 0;
    const type = response?.headers()['content-type'] ?? '';
    run.samples.push({ at: Date.now(), ms });
    if (status === 424) run.notPublished += 1;
    if (isFailure(status, type)) run.fail(`${status}${type.includes('text/html') ? ' web page' : ''} ${where(request.url())}`);
  });
  page.on('requestfailed', (request) => {
    if (done(request) && request.failure()?.errorText !== 'net::ERR_ABORTED') {
      run.fail(`${request.failure()?.errorText} ${where(request.url())}`);
    }
  });
  return state;
}

async function person(browser, options, run, delayMs) {
  await pause(run, delayMs);
  if (run.stopped) return;
  let context;
  try {
    context = await browser.newContext(options.session);
    run.open.add(context);
    await context.addInitScript(([key, value]) => globalThis.sessionStorage.setItem(key, value), SCOPE);
    const page = await context.newPage();
    const state = watch(page, run);
    while (!run.stopped && Date.now() < run.deadline) {
      for (const path of options.pages ?? PAGES) {
        if (run.stopped || Date.now() >= run.deadline) break;
        const from = Date.now();
        const asked = state.asked;
        await page.goto(new URL(path, options.base).href);
        if (!(await settle(run, state))) run.fail(`no answer within 30 s on ${path}`);
        else if (state.asked === asked) run.fail(`no data was asked for on ${path}`);
        run.visits.push(Date.now() - from);
        await pause(run, options.thinkMs * (0.5 + Math.random()));
      }
    }
  } catch (error) {
    run.fail(plain(error)); // after a stop this is only the session being closed, and is not counted
  } finally {
    run.open.delete(context);
    await context?.close().catch(() => {});
  }
}

export async function step(browser, users, options) {
  const run = { samples: [], failures: [], visits: [], notPublished: 0, stopped: null, open: new Set() };
  const { monitor } = options;
  // A stop closes every session at once, so that no further request goes out. The step keeps each close and waits
  // for it at the end: a session's own close() returns at once while this one is still at work.
  const closing = [];
  const stop = (reason) => {
    if (!reason || run.stopped) return;
    run.stopped = reason;
    for (const context of run.open) closing.push(context.close().catch(() => {}));
  };
  const judge = () => stop(stopReason({ samples: run.samples, failures: run.failures, ...monitor.state }, Date.now()));
  run.fail = (message) => {
    if (run.stopped) return;
    run.failures.push(message);
    judge();
  };
  // Not watching is not passing: a check that fails or runs out of time stops the test.
  let checking = null;
  const check = () => {
    checking ??= monitor.check().then(judge, (error) => stop(`cannot check the app: ${plain(error)}`))
      .finally(() => { checking = null; });
    return checking;
  };
  const from = Date.now();
  run.deadline = from + options.stepMs;
  let lastCheck = from;
  const timer = setInterval(() => {
    judge();
    if (Date.now() - lastCheck < LIMITS.checkMs) return;
    lastCheck = Date.now();
    check();
  }, 500);
  const stagger = Math.min(options.thinkMs, options.stepMs / 4) / users;
  await Promise.all(Array.from({ length: users }, (_, index) => person(browser, options, run, index * stagger)));
  clearInterval(timer);
  await checking;
  await check(); // once more, so that the last moments of the step are checked too
  await Promise.all(closing);
  const times = run.samples.map((sample) => sample.ms);
  // A screen that reads no figures would pass any test, so a run without them does not count.
  if (users && !times.length) stop('no data request was made');
  const summary = {
    users, visits: run.visits.length, requests: times.length, perSecond: Number((times.length / ((Date.now() - from) / 1000)).toFixed(1)),
    p50: percentile(times, 50), p95: percentile(times, 95), slowest: percentile(times, 100), screen95: percentile(run.visits, 95),
    notPublished: run.notPublished, failures: run.failures.length, stopped: run.stopped,
  };
  console.log(`${users} session(s) of one user: ${summary.visits} screens, ${summary.requests} requests (${summary.perSecond}/s), `
    + `50% under ${seconds(summary.p50)}, 95% under ${seconds(summary.p95)}, slowest ${seconds(summary.slowest)}, `
    + `screens 95% under ${seconds(summary.screen95)}, not published ${summary.notPublished}, failed ${summary.failures}`
    + `${Object.entries(monitor.state.peakMb).map(([app, mb]) => `, ${app} peak ${mb} MB`).join('')}`
    + `${summary.stopped ? `. STOPPED: ${summary.stopped}` : ''}`);
  return summary;
}

async function main() {
  const { values } = parseArgs({ options: {
    base: { type: 'string', default: 'http://localhost:4321' },
    steps: { type: 'string', default: '1,5,10,20' },
    minutes: { type: 'string', default: '5' },
    think: { type: 'string', default: '10' },
    app: { type: 'string' },
    'agreed-window': { type: 'boolean', default: false },
  } });
  const steps = values.steps.split(',').map(Number);
  const stepMs = Number(values.minutes) * 60_000;
  const thinkMs = Number(values.think) * 1000;
  if (!steps.every((users) => Number.isInteger(users) && users > 0 && users <= 20) || !(stepMs > 0) || !(thinkMs >= 0)) {
    throw new Error('Give --steps as whole numbers from 1 to 20, and --minutes and --think as numbers');
  }
  const local = isLocal(values.base);
  if (!local && !values['agreed-window']) throw new Error('That is not a local app. Run it only in an agreed test window, with --agreed-window');
  const apps = (values.app ?? '').split(',').filter(Boolean);
  if (!local && !apps.length) throw new Error('Give --app, the Cloud Foundry apps to watch for memory and restarts, comma separated');

  // Read before the first step: this is the state every later check is compared with.
  const monitor = createMonitor(local ? [] : apps);
  await monitor.check();
  const already = stopReason({ samples: [], failures: [], ...monitor.state }, Date.now());
  if (already) throw new Error(`Not started: ${already}`);

  const { chromium } = await import('playwright');
  const browser = await chromium.launch();
  try {
    let session = { httpCredentials: { username: 'demo', password: '' } }; // the local test server's one user
    if (!local) {
      const visible = await chromium.launch({ headless: false });
      const context = await visible.newContext();
      const page = await context.newPage();
      const signedIn = page.waitForResponse((response) => response.url().includes('companies/myAccess') && response.ok(), { timeout: 300_000 });
      console.log('Sign in in the window that opened.');
      await page.goto(values.base);
      await signedIn;
      session = { storageState: await context.storageState() };
      await visible.close();
    }
    const results = [];
    for (const users of steps) {
      results.push(await step(browser, users, { base: values.base, monitor, stepMs, thinkMs, session }));
      if (results.at(-1).stopped) break;
    }
    const last = results.at(-1);
    const passed = results.length === steps.length && !last.stopped && last.p95 < PASS.p95Ms;
    console.log(passed ? `PASS: ${last.users} session(s) of one user, no failures, 95% of responses under ${PASS.p95Ms / 1000} s` : 'NOT PASSED');
    process.exitCode = passed ? 0 : 1;
  } finally {
    await browser.close();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((error) => { console.error(error.message); process.exitCode = 2; });
}
