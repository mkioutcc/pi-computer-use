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
  const flow = yield native('run_script',{script},{target});
  assert.match(text(flow),/Pi Desktop Trial/);
  // Exercise the real Pi Codemode worker, not just the JSON shape of a direct tool response.
  const probe = yield {tool:'codemode',code:`
    const first = await tools.computer_use({action:'state',target:${JSON.stringify(target)},args:{observation:'both'}});
    if (first.isError || !first.snapshot || !first.content.some(b=>b.type==='image')) throw Error('missing computer_use image');
    const index = first.text.match(/\\[(\\d+)\\] Edit "收件人"/)[1];
    const token = first.text.match(/snapshot_id=(\\S+)/)[1]+':'+index;
    const batch = await tools.cua({action:'call',name:'run_steps',target:first.target,snapshot:first.snapshot,
      args:{steps:[{set_value:{element_token:token,value:'測試松鼠42'}}]},options:{fast:true,region:[20,71,220,35]}});
    if(batch.isError || !batch.snapshot || batch.native?.executed!==1) throw Error('native batch failed');
    image(batch.content.find(b=>b.type==='image'));text('codemode-image-ok');
  `};
  assert.match(text(probe),/codemode-image-ok/);
  const cropped=Buffer.from(probe.content.find(v=>v.type==='image').data,'base64');
  assert.equal(cropped.readUInt32BE(16),220);assert.equal(cropped.readUInt32BE(20),35);
  console.log('PASS Codemode got both tool images, emitted one 220x35 crop without another state');
  const pixels = yield simple('state',{target,args:JSON.stringify({observation:'pixels'})});
  assert(pixels.content.some(v=>v.type==='image'));assert.doesNotMatch(text(pixels),/\[\d+\] Edit/);
  const attempt = {target,snapshot:snapshot(pixels),x:55,y:350,toX:363,toY:379,duration_ms:420,steps:18,observation:'both'};
  const region=[24,326,412,95];
  const visual={verify:true,region,route_key:'canvas',delivery_mode:'auto',precision:true};
  const drag = yield simple('drag',{...attempt,...visual});
  assert.equal(drag.structuredContent.delivery,'background');
  assert(drag.structuredContent.visual.samples>=2);
  assert(drag.structuredContent.timing.calls>=2);
  assert.match(text(drag),/420ms \/ 18 steps/);
  evidence(drag,'region');
  console.log('visual',drag.structuredContent.visual);
  assert.equal(drag.details.effect,'dispatched_unverified');
  const drawn = /Ellipse 308x29/.test(text(drag));
  console.log('PASS background drag dispatched; readback:',drawn ? 'ellipse' : 'not verified');
  const fresh = yield simple('state',{target,observation:'both'});
  assert(fresh.content.some(v=>v.type==='image'));
  const foreground = simple('drag',{...attempt,...visual,snapshot:snapshot(fresh),delivery_mode:'foreground'});
  if (!visible) {
    if (drawn) assert.equal(drag.structuredContent.visual.status,'changed');
    const same = yield simple('state',{target,snapshot:snapshot(fresh),args:{verify:true,region,observation:'pixels'}});
    assert.equal(same.structuredContent.visual.status,'unchanged');
    const path=yield simple('drag_segments',{target,snapshot:snapshot(same),args:{
      points:[[60,350],[160,383],[375,370]],precision:true,observation:'both',delivery_mode:'background',
    }});
    assert.match(text(path),/2\/2 steps ok/);
    assert.match(text(path),/324ms \/ 54 steps/);
    assert.match(text(path),/Ellipse 215x13/);
    console.log('PASS two independent drags, precise interpolation, correct final size');
    const reduced=yield simple('state',{target,args:{max_image_dimension:300,observation:'pixels'}});
    const png=Buffer.from(reduced.content.find(b=>b.type==='image').data,'base64');
    assert(Math.max(png.readUInt32BE(16),png.readUInt32BE(20))<=300);
    const stale = yield {...foreground,snapshot:'invalid-snapshot',error:true};
    assert.match(text(stale),/快照已失效/);
    console.log('PASS stale input rejected; no Pi confirmation dialogs');
  } else {
    evidence(fresh,'background');
    assert(!drawn && !/Ellipse/.test(text(fresh)), 'Background gesture already took effect; do not replay');
    assert.match(text(fresh),/No live button|× 6/);
    {
      const retry = yield foreground;
      evidence(retry,'foreground');
      assert.equal(retry.structuredContent.visual.status,'changed');
      const remembered = yield simple('drag',{...visual,target,snapshot:snapshot(retry),x:60,y:360,toX:275,toY:387,observation:'both'});
      assert.equal(remembered.structuredContent.delivery,'foreground');
      assert.match(text(remembered),/330ms \/ 55 steps/);
      assert.match(text(remembered),/Ellipse 215x27/);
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
    const restored = yield simple('bring_to_front',{target:minimized.target,observation:'both'});
    evidence(restored,'restored');
    assert.equal((yield* resolve(title)).minimized,false);
    console.log('PASS modal selection and minimized restore');
  }
  fixture.verified=true;
}
