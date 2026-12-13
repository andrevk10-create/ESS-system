const assert = require('node:assert/strict');
const { witHoldDecision } = require('../scripts/lib/wit-hold-control');
const flows = require('../flows.json');
const getNode = id => flows.find(n => n.id === id);
const grid = getNode('esswitgrid_ctrl1');
const body = witHoldDecision.toString();
assert(grid.func.includes(body), 'Shipped flow must contain the tested decision function');
const decide = new Function(grid.func.slice(0, body.length) + ';return witHoldDecision;')();
const saveReadback = new Function('flow', 'msg', 'Date', getNode('esswit_readback_save').func);
const reply = new Function('flow', 'msg', 'Date', getNode('esswit_hold_reply').func);
assert(getNode('esswit_readback_save').wires.flat().includes(grid.id));
assert(getNode('esswit_readback_inj').wires.flat().includes('esswit_readback_request'));
assert.equal(getNode('esswit_readback_inj').repeat, '60');
assert(getNode('esswit_hold_catch').wires.flat().includes('esswit_hold_reply'));
assert(grid.wires[5].includes('essprefs_save'));
assert.match(grid.func, /if\(holdDecision\.released\)node\.send\(/);

const key = 'ess_wit_hold_session';
const sentAt = 1_800_000_000_000;
const binding = {
  deviceId:'wit', configEntryId:'entry',
  remoteEntity:'select.growatt_grid_remote_power_control_enable',
  authorityEntity:'select.growatt_grid_control_authority'
};
function fixture() {
  const values = new Map([[key, { phase:'release', sentAt, pending:true, ...binding }]]);
  const flow = { get:k => values.get(k), set:(k,v) => values.set(k,v) };
  function sample({started=20000, finished=25000, authority=0, remote=0, periods=0, changes={}}={}) {
    const readId = sentAt + started;
    flow.set('ess_wit_readback_pending', readId);
    saveReadback(flow, {
      witReadId:readId, witBinding:{...binding,...changes},
      witAuthority:{ success:true, values:[authority] },
      witReply:{ success:true, values:[remote,0,0,0,periods] }
    }, { now:() => sentAt + finished });
  }
  return {flow, sample, run:elapsed => decide(flow, sentAt + elapsed, false, true)};
}

{
  const {flow,sample,run} = fixture();
  sample();
  assert.equal(flow.get('ess_wit_control_readback').readStartedAt, sentAt + 20000);
  assert(!run(89999).released, 'Do not retire an in-flight command during the reply window');
  const recovered=run(90000);
  assert.equal(recovered.released,true,'Valid hardware readback ends Release without a callback');
  assert.equal(recovered.action,undefined,'Do not send duplicate Release when already clean');
  assert.equal(flow.get(key),null);
  assert.equal(run(91000),null,'Normal planning can proceed on next tick');
  assert.equal(reply(flow,{witHoldToken:sentAt},Date),null,'Late callback cannot revive released state');
}

for (const opts of [{}, {error:{message:'timed out'}}]) {
  const {flow,sample,run} = fixture();
  sample();
  reply(flow,{witHoldToken:sentAt,...opts},{now:() => sentAt+27000});
  assert.equal(run(30000).released,true,'A completed service uses the verified registers without waiting for the timeout');
}

for (const [label, opts, elapsed] of [
  ['pre-dispatch read completed later',{started:-1},90000],
  ['ambiguous same-tick read',{started:0},90000],
  ['expired completion',{},146000],
  ['expired sample start with recent completion',{started:1000,finished:40000},122000],
  ['wrong configured device',{changes:{deviceId:'other'}},90000],
  ['wrong integration entry',{changes:{configEntryId:'other'}},90000],
  ['wrong entity mapping',{changes:{remoteEntity:'select.other'}},90000],
  ['future sample',{started:91000,finished:92000},90000],
  ['authority still on',{authority:1},90000],
  ['remote power still on',{remote:1},90000],
  ['VPP periods still enabled',{periods:1},90000]
]) {
  const {flow,sample,run}=fixture();
  sample(opts);
  assert.notEqual(run(elapsed).released,true,label);
  assert(flow.get(key),label);
}

{
  const {flow,sample,run}=fixture();
  sample({periods:1});
  assert.equal(run(90000).action,'release','Still retry when the hardware is not clear');
  assert.equal(reply(flow,{witHoldToken:sentAt},Date),null,'Old attempt cannot acknowledge the new one');
  sample({started:95000,finished:97000});
  assert(!run(179999).released);
  assert.equal(run(180000).released,true,'Use only evidence from after the newest attempt');
}
console.log('WIT Hold Release: callback, timeout, readback provenance, retry and stale callbacks passed');
