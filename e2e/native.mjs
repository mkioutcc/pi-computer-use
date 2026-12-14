import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';

function evidence(result, label) {
  const img = result.content.find(v => v.type==='image' && v.mimeType==='image/png');
  assert(img, 'Expected fixture screenshot: '+label);
  mkdirSync('e2e-report',{recursive:true});
  writeFileSync('e2e-report/native-'+label+'.png',Buffer.from(img.data,'base64'));
}

// The loopback model in install.mjs serializes exactly one request at a time.
// The next request is derived from the actual observation, not guessed handles.
export function* nativeTrial(title, fixture, visible) {
  const simple = (action, fields={}) => ({action,...fields});
  const native = (name, args={}, fields={}) => ({tool:'cua',action:'call',name,args:JSON.stringify(args),...fields});
  const text = r => r.content.filter(v=>v.type==='text').map(v=>v.text).join('\n');
  const snapshot = r => assertDefined(text(r).match(/Pi snapshot=(\S+)/)?.[1]);
  const assertDefined = x => {assert(x);return x};
  const button = (r,label) => Number(assertDefined(text(r).match(new RegExp('\\[(\\d+)\\] Button "'+label+'"'))?.[1]));
  const resolve = function* (name) {
    const res = yield simple('windows',{filter:name});
    const list = JSON.parse(text(res).split('\n')[1]);
    assert.equal(list.length,1);assert.equal(list[0].pid,fixture.pid);assert.equal(list[0].title,name);
    assert.equal(list[0].app,'DeskTrial.exe');return list[0];
  };
  const {target,window_id} = yield* resolve(title);
  const tools = yield {tool:'cua',action:'list'};
  for (const name of ['run_steps','run_script','verify_state','bring_to_front','drag']) assert(text(tools).includes(name));
  const schema = yield {tool:'cua',action:'describe',name:'drag'};
  assert(JSON.parse(text(schema)).inputSchema.properties.delivery_mode);
  const first = yield simple('state',{target,observation:'both',timeout_ms:5000});
  assert.match(text(first),/Trial canvas/);
  const token = assertDefined(text(first).match(/snapshot_id=(\S+)/)?.[1]);
  const entry = assertDefined(text(first).match(/\[(\d+)\] Edit "收件人"/)?.[1]);
  const set = yield native('run_steps',{steps:[{tool:'set_value',args:{element_token:token+':'+entry,value:'測試松鼠42'}}],observe:{since:null}},{target,snapshot:snapshot(first)});
  assert.match(text(set),/測試松鼠42/);assert.equal(set.details.effect,'dispatched_unverified');
  const verify = yield native('verify_state',{expect:[{window:{exists:true}}]},{target});
  assert.equal(verify.details.effect,'verified');
  // This specific button stays in place and is not re-rendered when its sibling label changes.
  const plus = assertDefined(text(set).match(/snapshot_id=(\S+)/)?.[1])+':'+button(set,'\\+1');
  const batch = yield native('run_steps',{steps:Array.from({length:6},()=>({tool:'click',args:{element_token:plus}})),observe:{since:null}},{target,snapshot:snapshot(set)});
  assert.equal(batch.details.native.executed,6);assert.match(text(batch),/× 6/);
  console.log('PASS single shared MCP session; 6 clicks, 1 batch, ms:',batch.details.elapsedMs);
  const focused = yield simple('state',{target,query:'收件人',timeout_ms:5000});
  assert.match(text(focused),/測試松鼠42/);
  const script = 'const app=await cua.getApp({pid:'+fixture.pid+',windowId:'+window_id+'});return (await app.getState({include_screenshot:false})).window_title;';
  const flow = yield {...native('run_script',{script},{target}),approval:'script'};
  assert.match(text(flow),/Pi Desktop Trial/);
  const pixels = yield simple('state',{target,observation:'pixels'});
  assert(pixels.content.some(v=>v.type==='image'));assert.doesNotMatch(text(pixels),/\[\d+\] Edit/);
  const attempt = {target,snapshot:snapshot(pixels),x:55,y:350,toX:363,toY:379,duration_ms:420,steps:18,observation:'both'};
  const drag = yield simple('drag',attempt);
  assert.equal(drag.details.effect,'dispatched_unverified');
  const drawn = /Ellipse 308x29/.test(text(drag));
  console.log('PASS background drag dispatched; readback:',drawn ? 'ellipse' : 'not verified');
  const fresh = yield simple('state',{target,observation:'both'});
  assert(fresh.content.some(v=>v.type==='image'));
  const foreground = simple('drag',{...attempt,snapshot:snapshot(fresh),delivery_mode:'foreground'});
  if (!visible) {
    const denied = yield {...foreground,approval:'deny',error:true};
    assert.match(text(denied),/未獲授權/);
    console.log('PASS foreground refused before dispatch');
  } else {
    evidence(fresh,'background');
    assert(!drawn && !/Ellipse/.test(text(fresh)), 'Background gesture already took effect; do not replay');
    assert.match(text(fresh),/No live button|× 6/);
    {
      const retry = yield {...foreground,approval:'foreground'};
      evidence(retry,'foreground');
      assert.match(text(retry),/Ellipse 308x29/);
      console.log('PASS foreground drag 308x29');
    }
    const state = yield simple('state',{target});
    yield native('run_steps',{steps:[{tool:'click',args:{element_token:text(state).match(/snapshot_id=(\S+)/)[1]+':'+button(state,'Open dialog')}}]},{target,snapshot:snapshot(state)});
    const child = yield* resolve(title.replace('Pi Desktop Trial','Trial dialog'));
    const dialog = yield simple('state',{target:child.target,observation:'both'});
    evidence(dialog,'modal');
    const finish = button(dialog,'Finish dialog');
    yield native('run_steps',{steps:[{tool:'click',args:{element_token:text(dialog).match(/snapshot_id=(\S+)/)[1]+':'+finish}}]},{target:child.target,snapshot:snapshot(dialog)});
    const parent = yield* resolve(title);
    const parentView = yield simple('state',{target:parent.target});
    yield native('run_steps',{steps:[{tool:'click',args:{element_token:text(parentView).match(/snapshot_id=(\S+)/)[1]+':'+button(parentView,'Minimize')}}]},{target:parent.target,snapshot:snapshot(parentView)});
    const minimized = yield* resolve(title);assert.equal(minimized.minimized,true);
    const restored = yield {...simple('bring_to_front',{target:minimized.target,observation:'both'}),approval:'foreground'};
    evidence(restored,'restored');
    assert.equal((yield* resolve(title)).minimized,false);
    console.log('PASS modal selection and minimized restore');
  }
  fixture.verified=true;
}
