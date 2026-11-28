// node tests/poll.test.js — the live backend's polling on phones:
//  - coming back to the page (unlock / switch apps) must never start a second polling loop
//  - a check frozen while the page was in the background is dropped and a fresh one starts
//  - "Reconnecting…" only after 2 failed checks in a row, and checks that failed in the background don't count
const fs = require('fs'), path = require('path'), vm = require('vm');
const root = path.join(__dirname, '..');
let fails = 0, n = 0;
const ok = (c, m) => { n++; if (!c) { fails++; console.log('FAIL:', m); } };

function env() {
  // a fake clock, so the test controls every timer
  let now = 0, seq = 0;
  const timers = new Map();
  const setTimeout = (fn, ms) => { const id = ++seq; timers.set(id, { fn, at: now + ms }); return id; };
  const clearTimeout = (id) => timers.delete(id);
  const advance = (ms) => {
    const end = now + ms;
    for (;;) {
      const due = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      timers.delete(due[0]); now = due[1].at; due[1].fn();
    }
    now = end;
  };
  // fake JSONP: every <script> the backend adds is a pending request the test answers by hand
  const requests = [];
  let visHandler = null, v = 0;
  const statuses = [];
  const document = {
    hidden: false,
    createElement: () => ({ remove() { this.removed = true; } }),
    head: { appendChild: (s) => requests.push(s) },
    addEventListener: (ev, fn) => { if (ev === 'visibilitychange') visHandler = fn; },
  };
  const net = { fetchWorks: false, fetches: 0 };
  const fetch = async () => {
    net.fetches++;
    if (!net.fetchWorks) throw new TypeError('Failed to fetch');
    return { ok: true, status: 200, json: async () => ({ version: (++v) + ':f', actions: [] }) };
  };
  const ctx = {
    console, setTimeout, clearTimeout, document, Date: { now: () => now }, fetch, AbortController,
    CustomEvent: class { constructor(type, o) { this.type = type; this.detail = o && o.detail; } },
    dispatchEvent: (e) => statuses.push(e.detail),
  };
  ctx.window = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(root, 'js/backend.js'), 'utf8'), ctx);
  const be = ctx.createBackend({ API_URL: 'https://example.invalid/exec', POLL_MS: 2000 });
  const cbName = (s) => /callback=([^&]+)/.exec(s.src)[1];
  const pending = () => requests.filter((s) => !s.removed);
  return {
    be, ctx, document, statuses, requests, pending, advance, net,
    flush: () => new Promise((r) => setImmediate(r)),
    answer: (s) => { if (ctx[cbName(s)]) ctx[cbName(s)]({ version: (++v) + ':x', actions: [] }); },
    fail: (s) => s.onerror && s.onerror(),
    show: () => { document.hidden = false; visHandler && visHandler(); },
    hide: () => { document.hidden = true; visHandler && visHandler(); },
  };
}

(async () => {
  // ---- 1) coming back while a check is running: still only one loop
  let e = env();
  e.be.subscribe(() => {});
  ok(e.pending().length === 1, 'one check on start');
  let most = 1;
  for (let k = 0; k < 6; k++) {
    e.hide(); e.show();                        // unlock / switch back while the check is still running
    most = Math.max(most, e.pending().length);
    const [cur] = e.pending(); e.answer(cur); await e.flush();
    e.advance(2000); await e.flush();
    most = Math.max(most, e.pending().length);
  }
  ok(most === 1, 'never more than one check at a time (saw ' + most + ')');
  e.advance(2000); await e.flush();
  ok(e.pending().length === 1, 'still a single loop after many app switches (' + e.pending().length + ' running)');

  // ---- 2) a check frozen in the background is dropped when the page comes back; only one loop continues
  e = env();
  e.be.subscribe(() => {});
  e.answer(e.pending()[0]); await e.flush();
  e.document.hidden = true;
  e.advance(8000); await e.flush();            // background: slow polling starts a check, then the phone sleeps
  const frozen = e.pending()[0];
  ok(!!frozen, 'a check started in the background');
  e.show();                                    // back on the page
  ok(e.pending().includes(frozen) && e.pending().length === 2, 'a fresh check starts right away (the frozen one is dropped)');
  const fresh = e.pending().find((s) => s !== frozen);
  e.answer(fresh); await e.flush();
  e.answer(frozen); await e.flush();           // the frozen one finally answers: it must not start its own loop
  e.advance(2000); await e.flush();
  ok(e.pending().length === 1, 'one loop after the frozen check returns (' + e.pending().length + ' running)');

  // ---- 3) status: one hiccup isn't "Reconnecting…", two in a row is; background failures don't count
  e = env();
  e.be.subscribe(() => {});
  e.answer(e.pending()[0]); await e.flush();
  ok(e.statuses[e.statuses.length - 1] === 'live', 'live after a good check');
  e.advance(2000); e.fail(e.pending()[0]); await e.flush();
  ok(!e.statuses.includes('offline'), 'one failed check: no "Reconnecting…"');
  e.advance(2000); e.fail(e.pending()[0]); await e.flush();
  ok(e.statuses[e.statuses.length - 1] === 'offline', 'two failed checks in a row: "Reconnecting…"');
  e.advance(2000); e.answer(e.pending()[0]); await e.flush();
  ok(e.statuses[e.statuses.length - 1] === 'live', 'back to live on the next good check');
  e.document.hidden = true;
  for (let k = 0; k < 3; k++) { e.advance(8000); e.fail(e.pending()[0]); await e.flush(); }
  ok(e.statuses[e.statuses.length - 1] === 'live', 'failures while the phone is locked are ignored');

  // ---- 4) the script-style read is blocked (phone browser / ad blocker): the backup read takes over, no "Reconnecting…"
  e = env();
  e.net.fetchWorks = true;
  e.be.subscribe(() => {});
  e.fail(e.pending()[0]); await e.flush(); await e.flush();
  ok(e.net.fetches === 1 && e.statuses[e.statuses.length - 1] === 'live', 'blocked read: the backup read answers and the page stays live');
  e.advance(2000); await e.flush(); await e.flush();
  ok(e.pending().length === 0 && e.net.fetches === 2, 'it keeps using the backup read that works');
  ok(!e.statuses.includes('offline'), 'never "Reconnecting…" while the backup works');
  const d = e.be.diag ? e.be.diag() : '';
  ok(/backup/i.test(d) && /blocked|unreachable/i.test(d), 'diagnostics say what happened: ' + d);

  // ---- 5) after a failed check it tries again sooner (1 s, not 2 s)
  e = env();
  e.be.subscribe(() => {});
  e.answer(e.pending()[0]); await e.flush();
  e.advance(2000); e.fail(e.pending()[0]); await e.flush(); await e.flush();
  e.advance(1000); await e.flush();
  ok(e.pending().length === 1, 'retries 1 s after a failed check');

  console.log(fails ? fails + '/' + n + ' failed' : n + '/' + n + ' passed');
  process.exit(fails ? 1 : 0);
})();
