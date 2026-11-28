// node tests/batch.test.js — Whimpering Wastes: new order + filling several picks at once (actMany)
// Order (X = coin-toss winner): X pick, Y pick, X ban, Y ban, X fills Stage 1 (2), Y fills Stage 1 (2),
// X fills Stage 2 (3), Y fills Stage 2 (3).
const path = require('path'), fs = require('fs'), vm = require('vm');
const root = path.join(__dirname, '..');
const ctx = { window: {}, console, Date, Math, JSON };
ctx.window = ctx; vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(root, 'js/bracket-core.js'), 'utf8') + ';window.BracketCore=BracketCore;', ctx);
vm.runInContext(fs.readFileSync(path.join(root, 'js/draft-core.js'), 'utf8'), ctx);
const D = ctx.DraftCore;
let fails = 0, n = 0;
const ok = (c, m) => { n++; if (!c) { fails++; console.log('FAIL:', m); } };
const throws = (f, m) => { try { f(); ok(false, m + ' (did not throw)'); } catch (e) { ok(true, m); } };

// ---- order
const seq = D.buildSequence('A').map((x) => x.team + x.type[0] + x.stage).join(' ');
ok(seq === 'Ap1 Bp1 Ab0 Bb0 Ap1 Ap1 Bp1 Bp1 Ap2 Ap2 Ap2 Bp2 Bp2 Bp2', 'new order for coin winner A: ' + seq);
const seqB = D.buildSequence('B').map((x) => x.team + x.type[0] + x.stage).join(' ');
ok(seqB === 'Bp1 Ap1 Bb0 Ab0 Bp1 Bp1 Ap1 Ap1 Bp2 Bp2 Bp2 Ap2 Ap2 Ap2', 'coin winner B goes first everywhere: ' + seqB);

// ---- groups
let s = D.emptyState();
s = D.apply(s, { op: 'flip' }); s.firstTeam = 'A'; s.sequence = D.buildSequence('A');
const g = () => D.currentGroup(s);
ok(g().count === 1 && g().team === 'A' && g().type === 'pick', 'first pick is a single step');
s = D.apply(s, { op: 'act', team: 'A', char: 'Jiyan' });
s = D.apply(s, { op: 'act', team: 'B', char: 'Verina' });
s = D.apply(s, { op: 'act', team: 'A', char: 'Carlotta' });   // A bans Carlotta against B
s = D.apply(s, { op: 'act', team: 'B', char: 'Jinhsi' });     // B bans Jinhsi against A
ok(g().count === 2 && g().team === 'A' && g().stage === 1, 'A fills the rest of Stage 1 (2 slots)');

// ---- actMany: rules
throws(() => D.apply(s, { op: 'actMany', team: 'B', chars: ['Zani', 'Lupa'] }), 'B cannot fill on A turn');
throws(() => D.apply(s, { op: 'actMany', team: 'A', chars: ['Zani', 'Lupa', 'Brant'] }), 'no more picks than empty slots');
throws(() => D.apply(s, { op: 'actMany', team: 'A', chars: ['Zani', 'Zani'] }), 'same resonator twice in one batch');
throws(() => D.apply(s, { op: 'actMany', team: 'A', chars: ['Zani', 'Jinhsi'] }), 'banned-against resonator refused');
throws(() => D.apply(s, { op: 'actMany', team: 'A', chars: [] }), 'empty batch refused');
let t = s;
try { D.apply(s, { op: 'actMany', team: 'A', chars: ['Zani', 'Jinhsi'] }); } catch (e) { /* refused */ }
ok(t.actions.length === 4, 'a refused batch saves nothing');

// partial fill is allowed (1 of 2)
let part = D.apply(s, { op: 'actMany', team: 'A', chars: ['Zani'] });
ok(part.actions.length === 5 && D.currentGroup(part).team === 'A' && D.currentGroup(part).count === 1, 'partial fill leaves 1 slot for A');

// full draft in 8 saves
s = D.apply(s, { op: 'actMany', team: 'A', chars: ['Zani', 'Verina'] });   // mirror pick Verina allowed
ok(s.actions.length === 6 && g().team === 'B' && g().count === 2, 'A Stage 1 filled in one save; B next (2)');
s = D.apply(s, { op: 'actMany', team: 'B', chars: ['Lupa', 'Jiyan'] });
ok(g().team === 'A' && g().stage === 2 && g().count === 3, 'A fills Stage 2 (3)');
s = D.apply(s, { op: 'actMany', team: 'A', chars: ['Changli', 'Brant', 'Encore'] });
ok(g().team === 'B' && g().stage === 2 && g().count === 3, 'B fills Stage 2 (3)');
s = D.apply(s, { op: 'actMany', team: 'B', chars: ['Phoebe', 'Lily', 'Changli'] });
ok(!D.currentStep(s) && s.actions.length === 14, 'draft complete: 14 picks/bans in 8 saves');
ok(s.actions.slice(8, 11).every((a) => a.team === 'A' && a.type === 'pick'), 'stage 2 picks recorded for A');
throws(() => D.apply(s, { op: 'actMany', team: 'A', chars: ['Yinlin'] }), 'nothing after complete');
// single act still works in a group
let one = D.apply(D.emptyState(), { op: 'flip' });
one.firstTeam = 'B'; one.sequence = D.buildSequence('B');
['Jiyan', 'Verina', 'Carlotta', 'Jinhsi'].forEach((c, i) => { one = D.apply(one, { op: 'act', team: i % 2 ? 'A' : 'B', char: c }); });
one = D.apply(one, { op: 'act', team: 'B', char: 'Zani' });
ok(one.actions.length === 5 && D.currentGroup(one).team === 'B' && D.currentGroup(one).count === 1, 'single picks still work inside a group');

// ---- the Apps Script has the same order and the actMany op
const gs = fs.readFileSync(path.join(root, 'apps-script/Code.gs'), 'utf8').replace(/\r\n/g, '\n');
const fmt = eval(gs.match(/const FORMAT = (\[[\s\S]*?\]);/)[1]);
ok(JSON.stringify(fmt) === JSON.stringify(D.FORMAT), 'apps-script/Code.gs FORMAT matches js/draft-core.js');
ok(/case 'actMany':/.test(gs), "apps-script/Code.gs handles 'actMany'");

console.log(fails ? fails + '/' + n + ' failed' : n + '/' + n + ' passed');
process.exit(fails ? 1 : 0);
