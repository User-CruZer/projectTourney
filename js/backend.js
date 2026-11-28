/*
 * Two interchangeable backends with the same interface:
 *   getState() -> Promise<state>
 *   send(op)   -> Promise<state>   (rejects with Error on invalid op)
 *   subscribe(cb)                  (cb(state) whenever state changes)
 */
(function (global) {
  /* ---------- Google Sheets (Apps Script web app) ---------- */
  function remoteBackend(cfg) {
    let lastVersion = -1;
    let listeners = [];
    let timer = null;

    // Reads use JSONP (a <script> tag) first: the OBS browser source blocks fetch to Apps Script with a CORS
    // error, script tags are not subject to CORS. Some phone browsers / ad blockers block that kind of cross-site
    // script instead, so a failed read is retried right away as a normal fetch (Apps Script allows it from any
    // site), and whichever way works is used from then on.
    const READ_TIMEOUT = 10000;
    let via = 'script';
    const recent = [];   // the last few checks, for diag()
    function note(entry) { recent.push(entry); if (recent.length > 8) recent.shift(); }

    function getStateScript() {
      return new Promise((resolve, reject) => {
        const cb = '__hwState' + Date.now() + Math.floor(Math.random() * 1e6);
        const script = document.createElement('script');
        const timer = setTimeout(() => done(new Error('Timed out')), READ_TIMEOUT);
        function done(err, data) {
          clearTimeout(timer);
          delete global[cb];
          script.remove();
          err ? reject(err) : resolve(data);
        }
        global[cb] = (data) => done(null, data);
        script.onerror = () => done(new Error('Blocked or unreachable'));
        script.src = cfg.API_URL + '?callback=' + cb + '&t=' + Date.now();
        document.head.appendChild(script);
      });
    }

    async function getStateFetch() {
      const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = setTimeout(() => ctrl && ctrl.abort(), READ_TIMEOUT);
      try {
        const res = await fetch(cfg.API_URL + '?t=' + Date.now(), { cache: 'no-store', signal: ctrl ? ctrl.signal : undefined });
        if (!res.ok) throw new Error('Server answered ' + res.status);
        return await res.json();
      } catch (e) {
        throw new Error(e && e.name === 'AbortError' ? 'Timed out' : (e && e.message) || 'No connection');
      } finally {
        clearTimeout(timer);
      }
    }

    /** One read: the way that worked last time first, the other one as a backup. */
    async function getState() {
      const order = via === 'fetch' ? ['fetch', 'script'] : ['script', 'fetch'];
      let lastErr = null;
      for (const how of order) {
        if (how === 'fetch' && typeof fetch !== 'function') continue;
        const t0 = Date.now();
        try {
          const state = await (how === 'fetch' ? getStateFetch() : getStateScript());
          note({ ok: true, how, ms: Date.now() - t0 });
          via = how;
          return state;
        } catch (e) {
          note({ ok: false, how, ms: Date.now() - t0, err: e.message });
          lastErr = e;
        }
      }
      throw lastErr || new Error('No connection');
    }

    /** Short text about the last few checks (tap the connection pill on the control page). */
    function diag() {
      const name = (how) => (how === 'fetch' ? 'backup read' : 'normal read');
      const sec = (ms) => (ms / 1000).toFixed(1) + 's';
      const lines = recent.map((r) => (r.ok ? '✓ ' + sec(r.ms) : '✗ ' + r.err.toLowerCase() + ' after ' + sec(r.ms)) + ' (' + name(r.how) + ')');
      return (lines.length ? 'Last checks: ' + lines.join(' · ') : 'No checks yet') + '. Using: ' + name(via) + '.';
    }

    async function send(op) {
      // text/plain avoids a CORS preflight, which Apps Script can't answer.
      const res = await fetch(cfg.API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(op),
      });
      const data = await res.json();
      failsInARow = 0;                           // the server answered: we're connected
      if (data.state) emit(data.state);
      if (!data.ok) throw new Error(data.error || 'Request failed');
      return data.state;
    }

    // version = "<counter>:<hash>". A poll that started before a save can answer after it
    // with the older state; skip it, or the page would briefly jump back (and replay animations).
    // Same counter but different content is either a manual edit in the Sheet, or a read taken in the middle
    // of a save / an out-of-date cached copy (which made a new pick show, vanish and lock in a second time).
    // Such a state is only shown once a second read agrees with it.
    let lastCounter = -1;
    let pending = null;
    function emit(state) {
      if (state.version === lastVersion) { pending = null; return; }
      const counter = parseInt(String(state.version), 10);
      if (isFinite(counter)) {
        if (counter < lastCounter) return;
        if (counter === lastCounter && pending !== state.version) { pending = state.version; return; }
        lastCounter = counter;
      }
      pending = null;
      lastVersion = state.version;
      listeners.forEach((cb) => cb(state));
    }

    // One polling loop only. Each check gets a number; a newer check takes over and an older one that answers
    // late is dropped (it doesn't schedule another round). Before this, coming back to the page while a check was
    // running started a second loop, then a third… — phones (unlock, app switching) piled up requests until
    // Apps Script slowed down and the page kept showing "Reconnecting…".
    let gen = 0, inFlight = false, startedAt = 0, startedHidden = false, failsInARow = 0;
    const status = (s) => global.dispatchEvent(new CustomEvent('backend-status', { detail: s }));

    async function poll() {
      const my = ++gen;
      clearTimeout(timer);
      inFlight = true; startedAt = Date.now(); startedHidden = document.hidden;
      const hiddenAtStart = startedHidden;
      let ok = false;
      try {
        const state = await getState();
        if (my !== gen) return;                  // a newer check took over
        emit(state);
        ok = true;
      } catch (e) {
        if (my !== gen) return;
      }
      inFlight = false;
      if (ok) {
        failsInARow = 0;
        status('live');
      } else if (!hiddenAtStart && !document.hidden) {
        // A check that ran while the page was in the background (phone locked, another app) doesn't count,
        // and a single slow/failed check isn't an outage: "Reconnecting…" only after 2 in a row.
        if (++failsInARow >= 2) status('offline');
      }
      // after a failed check, try again sooner (1 s) so a hiccup is over quickly
      const delay = document.hidden ? cfg.POLL_MS * 4 : ok ? cfg.POLL_MS : Math.min(cfg.POLL_MS, 1000);
      timer = setTimeout(poll, delay);
    }

    function subscribe(cb) {
      listeners.push(cb);
      if (!gen) {
        poll();
        // Hidden pages (and OBS sources in another scene) poll slowly; catch up as soon as they show.
        // A check still running is kept, unless it began in the background or is stuck (the phone froze it).
        document.addEventListener('visibilitychange', () => {
          if (document.hidden) return;
          if (!inFlight || startedHidden || Date.now() - startedAt > 4000) poll();
        });
      }
    }

    // _listen / _receive: for tests (tests/backend.test.js) — add a listener without polling, feed a read in by hand.
    return { mode: 'sheets', getState, send, subscribe, diag, _listen: (cb) => listeners.push(cb), _receive: emit };
  }

  /* ---------- Local demo (localStorage, syncs across tabs) ---------- */
  function localBackend(cfg) {
    const KEYS = storageKeys(cfg);
    const KEY = KEYS.draft;
    let listeners = [];

    function read() {
      try {
        const raw = localStorage.getItem(KEY);
        const parsed = raw && JSON.parse(raw);
        if (parsed && parsed.schema === 2) {
          if (!parsed.bracket) parsed.bracket = BracketCore.emptyBracket();
          parsed.uniquePicks = DraftCore.UNIQUE_PICKS;   // rule comes from the code, not old saved data
          parsed.bracketLog = undoLog().length ? undoLog()[undoLog().length - 1].log : '';
          return parsed;
        }
      } catch (_) {}
      const s = DraftCore.emptyState();
      localStorage.setItem(KEY, JSON.stringify(s));
      return s;
    }

    // Bracket undo history: [{ time, log, snapshot }] (newest last), like the Sheet's BracketLog tab.
    const LOG_KEY = KEYS.log;
    function undoLog() {
      try { return JSON.parse(localStorage.getItem(LOG_KEY)) || []; } catch (_) { return []; }
    }

    async function getState() {
      const s = read();
      s.now = Date.now();
      return s;
    }

    async function send(op) {
      const cur = read();
      let next;
      if (BracketCore.OPS.includes(op.op)) {
        const res = BracketCore.apply(cur, op);
        next = res.state;
        const log = undoLog();
        log.push({ time: Date.now(), log: res.log, snapshot: BracketCore.snapshot(cur) });
        localStorage.setItem(LOG_KEY, JSON.stringify(log.slice(-50)));
      } else if (op.op === 'undoBracket') {
        const log = undoLog();
        const last = log.pop();
        if (!last) throw new Error('Nothing to undo.');
        next = Object.assign({}, cur, last.snapshot);
        next.sequence = DraftCore.buildSequence(next.firstTeam);
        localStorage.setItem(LOG_KEY, JSON.stringify(log));
      } else {
        next = DraftCore.apply(cur, op);
      }
      next.version = (cur.version || 0) + 1;
      next.now = Date.now();
      next.bracketLog = undoLog().length ? undoLog()[undoLog().length - 1].log : '';
      localStorage.setItem(KEY, JSON.stringify(next));
      listeners.forEach((cb) => cb(next));
      return next;
    }

    function subscribe(cb) {
      listeners.push(cb);
      // "now" must be the current time, not when the state was last saved —
      // the overlay uses it to decide whether a coin flip just happened.
      cb(Object.assign(read(), { now: Date.now() }));
      global.addEventListener('storage', (e) => {
        if (e.key === KEY && e.newValue) cb(JSON.parse(e.newValue));
      });
      global.dispatchEvent(new CustomEvent('backend-status', { detail: 'local' }));
    }

    return { mode: 'local', getState, send, subscribe };
  }

  /** Demo-mode localStorage keys; Hologram keeps its own so it never overwrites the Whimpering Wastes demo. */
  function storageKeys(cfg) {
    const p = cfg && cfg.MODE === 'hologram' ? 'projectTourney.hologram.' : 'projectTourney.';
    return { draft: p + 'draft', log: p + 'bracketLog' };
  }

  global.createBackend = (cfg) => (cfg.API_URL ? remoteBackend(cfg) : localBackend(cfg));
  global.createBackend.storageKeys = storageKeys;
})(window);
