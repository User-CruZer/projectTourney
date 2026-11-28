// node tests/third.test.js — 3rd place match ("3-1"): the two semifinal losers; winner = 3rd, loser = 4th.
const path = require('path'), fs = require('fs'), vm = require('vm');
const root = path.join(__dirname, '..');
const ctx = { window: {}, console, Date, Math, JSON };
ctx.window = ctx; vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(root, 'js/bracket-core.js'), 'utf8') + ';window.BracketCore=BracketCore;', ctx);
const B = ctx.BracketCore;
let fails = 0, n = 0;
const ok = (c, m) => { n++; if (!c) { fails++; console.log('FAIL:', m); } };
const throws = (f, m) => { try { f(); ok(false, m + ' (did not throw)'); } catch (e) { ok(true, m); } };

const players = 'P1 P2 P3 P4 P5 P6 P7 P8 P9 P10 P11 P12 P13 P14 P15 P16'.split(' ');
let s = { teams: { A: '', B: '' }, actions: [], scores: { A: ['', ''], B: ['', ''] }, bracket: B.emptyBracket() };
const run = (op) => { s = B.apply(s, op).state; };
run({ op: 'setPlayers', list: players });
const win = (id, w) => run({ op: 'setWinner', id, w });

ok(B.parse('3-1') && B.parse('3-1').r === 3, '3-1 is a valid match id');
ok(!B.parse('3-2') && !B.parse('2-2'), 'no other extra matches');
ok(B.matchIds().length === 16 && B.matchIds()[14] === '3-1' && B.matchIds()[15] === '3-0', '16 matches; 3rd place is played before the final');
throws(() => run({ op: 'loadMatch', id: '3-1' }), '3rd place cannot load before the semifinals are done');

// top player wins every match up to the semifinals
for (let i = 0; i < 8; i++) win('0-' + i, 'A');      // P1 P3 P5 … P15
for (let i = 0; i < 4; i++) win('1-' + i, 'A');      // P1 P5 P9 P13
ok(B.participants(s.bracket, 3, 1).join() === ',', 'no 3rd place players yet');
win('2-0', 'A');                                      // P1 beats P5
ok(B.participants(s.bracket, 3, 1).join() === 'P5,', 'semifinal 1 loser is the top of the 3rd place match');
win('2-1', 'B');                                      // P13 beats P9
ok(B.participants(s.bracket, 3, 1).join() === 'P5,P9', '3rd place: P5 vs P9');
ok(B.participants(s.bracket, 3, 0).join() === 'P1,P13', 'final unchanged: P1 vs P13');

run({ op: 'loadMatch', id: '3-1' });
ok(s.teams.A === 'P5' && s.teams.B === 'P9' && s.bracket.current === '3-1', '3rd place match loads into the draft');
// rename in the draft goes back to the right bracket slot
s.teams.B = 'P9x'; B.syncBracketFromTeams(s);
ok(s.bracket.players[8] === 'P9x' && B.participants(s.bracket, 3, 1)[1] === 'P9x', 'renaming a 3rd place player updates the bracket');
s.teams.B = 'P9'; B.syncBracketFromTeams(s);

s.scores = { A: ['100', '100'], B: ['50', '50'] };
run({ op: 'confirmWinner' });
ok(B.winner(s.bracket, 3, 1) === 'P5' && B.loser(s.bracket, 3, 1) === 'P9', 'confirm winner works for 3rd place');
ok(B.champion(s.bracket) === '', '3rd place result does not crown a champion');
win('3-0', 'B');
ok(B.standings(s.bracket).join() === 'P13,P1,P5,P9', 'standings 1st–4th: ' + B.standings(s.bracket).join());

// changing the final keeps 3rd place; changing a semifinal clears it
win('3-0', 'A');
ok(!!s.bracket.results['3-1'], 'flipping the final keeps the 3rd place result');
win('2-0', 'B');                                      // P5 now wins semifinal 1 → P1 plays for 3rd
ok(!s.bracket.results['3-1'] && !s.bracket.results['3-0'], 'flipping a semifinal clears the final and 3rd place');
ok(B.participants(s.bracket, 3, 1).join() === 'P1,P9', 'new 3rd place players after the change');
win('3-1', 'B');
run({ op: 'clearResult', id: '1-0' });
ok(!s.bracket.results['3-1'] && !s.bracket.results['2-0'], 'clearing an earlier round clears 3rd place too');
ok(B.downstream(3, 1).length === 0 && B.downstream(3, 0).length === 0, 'the final and 3rd place feed nothing');

// both Apps Script copies must match the site copy
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8').replace(/\r\n/g, '\n');
['apps-script/BracketCore.gs', 'apps-script-hologram/BracketCore.gs'].forEach((f) =>
  ok(read(f) === read('js/bracket-core.js'), f + ' is an exact copy of js/bracket-core.js'));

console.log(fails ? fails + '/' + n + ' failed' : n + '/' + n + ' passed');
process.exit(fails ? 1 : 0);
