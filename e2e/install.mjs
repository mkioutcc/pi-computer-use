// Isolated Pi install + real RPC and desktop transports. Local deterministic model;
// no model account, user session, desktop input or real window titles needed.
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

import { nativeTrial } from './native.mjs';
const native = process.argv.includes('--native');
const visible = native && process.argv.includes('--visible');
let trial, current, callNo = 0;
const sky = process.argv.includes('--sky');
const empty = process.argv.includes('--empty');
const remote = process.argv.includes('--github');
const cuaOnly = process.argv.includes('--cua-only');
const target = 'Pi Desktop Trial ' + randomUUID();
let fixture, nextAction;
const base = process.env.PI_CODING_AGENT_DIR || join(homedir(), '.pi/agent');
const cli = process.env.PI_TEST_CLI || join(base,'install/releases',readFileSync(join(base,'install/current-version'),'utf8').trim(),'node_modules/@earendil-works/pi-coding-agent/dist/cli.js');
const temp = mkdtempSync(join(tmpdir(),'pi desktop install '));
const agent = join(temp,'agent');
const pkg = remote ? 'git:github.com/mkioutcc/pi-computer-use' : join(temp,'package');
const env = { ...process.env, PI_CODING_AGENT_DIR: agent, PI_OFFLINE:'1', npm_config_offline:'true' };
if (remote) {
  delete env.PI_OFFLINE; delete env.npm_config_offline;
  env.npm_config_cache = join(temp,'npm-cache');
}
const opts = { env, cwd:temp, encoding:'utf8', timeout:90000, windowsHide:true };
const pi = (...args) => execFileSync(process.execPath, [cli, ...args], opts);
const npm = (cwd, ...args) => execFileSync(process.env.ComSpec, ['/d','/c','npm', ...args], { ...opts, cwd });
const sent = [];
const server = createServer(async (req,res) => {
  let body=''; req.setEncoding('utf8'); for await (const chunk of req) body+=chunk;
  const {messages} = JSON.parse(body);
  const last = messages.at(-1);
  const initial = last.role === 'user';
  if (initial) sent.push(JSON.stringify(last.content));
  const ask = initial || nextAction;
  const {tool='computer_use',approval,error,...args} = nextAction || {action:'windows',filter:fixture ? target : 'PiManufacturedNonexistentWindow_7a91'};
  current={tool,approval,error,args};
  nextAction = undefined;
  const delta = ask ? {role:'assistant',tool_calls:[{index:0,id:`call_${++callNo}_${args.action}`,type:'function',function:{name:tool,arguments:JSON.stringify(args)}}]} : {role:'assistant',content:'OK'};
  res.writeHead(200, {'Content-Type':'text/event-stream'});
  for (const [data, reason] of [[delta,null],[{},ask?'tool_calls':'stop']]) {
    res.write('data: '+JSON.stringify({id:'trial',object:'chat.completion.chunk',created:1,model:'test',choices:[{index:0,delta:data,finish_reason:reason}]})+'\n\n');
  }
  res.end('data: [DONE]\n\n');
});
async function rpc(commands, extra = {}) {
  const child = spawn(process.execPath,[cli,'--mode','rpc','--no-session','--no-approve','--offline','--no-mcp','--no-skills','--no-context-files','--provider','loopback','--model','test','--tools',native ? 'computer_use,cua' : 'computer_use'], {cwd:temp,env:{...env,...extra},windowsHide:true});
  const closed = once(child,'close');
  const timeout = setTimeout(()=>child.kill(),55000);
  const lines = createInterface({input:child.stdout})[Symbol.asyncIterator]();
  child.stderr.on('data',d=>process.stderr.write(String(d).slice(0,300)));
  let seq=0;
  function send(message) { child.stdin.write(JSON.stringify({id:String(++seq),...message})+'\n'); }
  try {
    for (const [cmd,expected] of commands) {
      const task = typeof expected === 'string';
      send(cmd==='commands'?{type:'get_commands'}:{type:'prompt',message:'/computer-use '+cmd});
      let answer='',engine,settled=false,handled=false;
      while (!handled || (task && !settled)) {
        const {value,done}=await lines.next(); assert(!done,'Pi RPC unexpectedly closed');
        const row=JSON.parse(value);
        if(row.type==='extension_ui_request') {
          if(row.method==='confirm') {
            const expected = trial && current.approval && row.message.includes(target) && row.message.includes('pid='+fixture.pid);
            const yes = expected && (current.approval==='script' && row.title==='Cua · run_script' || visible && current.approval==='foreground');
            child.stdin.write(JSON.stringify({type:'extension_ui_response',id:row.id,confirmed:!!yes})+'\n');
            assert(expected,'Unexpected consent request');
          }
          if(row.method==='notify')answer+=row.message;
        }
        if(row.type==='response' && row.id===String(seq)) {
          assert(row.success,row.error);handled=true;
          if(cmd==='commands') assert.equal(row.data.commands.filter(c=>c.name==='computer-use').length,1);
          else assert.equal(row.data.disposition,'handled');
        }
        if(row.type==='tool_execution_end') {
          if(trial) {
            assert.equal(!!row.isError,!!current.error, current.args.action + ' ' + (current.args.name??'') + ': ' + row.result.content[0].text.slice(0,450));
            engine ??= row.result.details?.engine;
            nextAction=trial.next(row.result).value;
            continue;
          }
          assert(!row.isError,row.result.content[0].text.slice(0,250));engine=row.result.details.engine;
          const text = row.result.content[0].text;
          if (!fixture) assert.match(text,/0 windows/);
          else if (row.result.details.action === 'windows') {
            const found = JSON.parse(text.split('\n')[1]);
            assert.equal(found.length,1);assert.equal(found[0].title,target);assert.equal(found[0].app,'DeskTrial.exe');
            nextAction = {action:'state',target:found[0].target};
          } else if (row.result.details.action === 'state') {
            const [,key,snapshot] = text.match(/target=(\S+) · Pi snapshot=(\S+)/);
            const [,index] = text.match(/\[(\d+)\] Edit "收件人"/);
            nextAction = {action:'set',target:key,snapshot,element:Number(index),text:'測試松鼠42'};
          } else {
            assert.equal(row.result.details.action,'set');
            assert.match(text,/value="測試松鼠42"/);fixture.verified=true;
          }
        }
        if(row.type==='agent_settled')settled=true;
        if(row.type==='auto_retry_start')throw Error('Unexpected retry');
      }
      if(task) assert.equal(engine,expected);
      else if(expected)assert.match(answer,expected);
      console.log('PASS',cmd,engine??answer);
    }
  } finally {
    child.stdin.end();await closed;clearTimeout(timeout);
  }
}
try {
  mkdirSync(agent);
  server.listen(0,'127.0.0.1');await once(server,'listening');
  writeFileSync(join(agent,'models.json'),JSON.stringify({providers:{loopback:{baseUrl:`http://127.0.0.1:${server.address().port}/v1`,api:'openai-completions',apiKey:'local-test-only',models:[{id:'test'}]}}}));
  if (!remote) {
    const source = join(temp,'source');mkdirSync(source);
    const manifest = JSON.parse(readFileSync('package.json','utf8'));
    for(const file of ['package.json',...manifest.files]) copyFileSync(file,join(source,file));
    // npm 12 keys results by package name; older clients return an array.
    const [packed]=Object.values(JSON.parse(npm(source,'pack','--ignore-scripts','--json')));
    assert(packed.files.every(f=>!f.path.includes('/') && (f.path==='LICENSE' || /\.(ts|md|json)$/.test(f.path))));
    execFileSync(join(process.env.SystemRoot,'System32/tar.exe'),['-xf',join(source,packed.filename)],opts);
    copyFileSync('package-lock.json',join(pkg,'package-lock.json'));
    npm(pkg,'ci','--ignore-scripts','--no-audit','--no-fund');
  }
  console.log(pi('install',pkg));
  if (empty) {
    await rpc([['commands'],['doctor',/安裝其中一種即可/],['start',/cua.ai[\s\S]*developers.openai.com/],
      ['只查測試視窗',/沒有可用的桌面引擎/],['cua 只查測試視窗',/cua.ai/],['codex 只查測試視窗',/developers.openai.com/]]);
    assert.equal(sent.length,0,'Missing dependencies should not start a model run');
  } else {
    await rpc([['commands'],['doctor',/MCP 可用/],['help',/桌面任務/],['cua',/cua MCP 已連線/],
      ...(sky ? [['codex 只查測試視窗','codex'],['status',/· cua · 未連線/]] : []),
      ['只查測試視窗','cua'],['auto 只查測試視窗','cua'],['status',/· cua · cua MCP 已連線/],['stop',/未連線/]]);
    assert(sent.every(t=>t.includes('只查測試視窗')) && sent.length===(sky?3:2));
    await rpc([['doctor',/CUA_DRIVER_PATH/],['status',/未連線/]],{CUA_DRIVER_PATH:join(temp,'missing.exe')});
    if(cuaOnly) await rpc([['doctor',/未安裝 Codex App/],['codex',/developers.openai.com/],['只查測試視窗','cua']]);
    if(sky) {
      // Only hide Cua from this child, never uninstall the host's driver.
      await rpc([['doctor',/可單獨使用/],['cua',/cua.ai/],['codex 只查測試視窗','codex']],{
        LOCALAPPDATA:temp,ProgramFiles:temp,CUA_DRIVER_PATH:'',PATH:join(process.env.SystemRoot,'System32')
      });
    }
    const bin = join(temp,'DeskTrial.exe');
    execFileSync(join(process.env.SystemRoot,'Microsoft.NET/Framework64/v4.0.30319/csc.exe'),['/nologo','/target:winexe','/codepage:65001','/out:'+bin,join(process.cwd(),'e2e/DeskTrial.cs')],opts);
    fixture=spawn(bin,[target.slice('Pi Desktop Trial '.length)],{cwd:temp,stdio:['pipe','pipe','inherit'],env:{...env,DESK_TRIAL_CANVAS:native?'1':'0',DESK_TRIAL_VISIBLE:visible?'1':'0'}});
    const ready=once(fixture.stdout,'data',{signal:AbortSignal.timeout(7000)});
    await ready;
    if(native) {trial=nativeTrial(target,fixture,visible);nextAction=trial.next().value;}
    await rpc([['cua 測試視窗填寫收件人','cua']]);
    assert(fixture.verified,'Expected a verified Chinese field value');
    console.log('PASS native WinForms: select window, read state, set and verify Unicode');
  }
  console.log(pi('remove',pkg));
  assert(!JSON.parse(readFileSync(join(agent,'settings.json'),'utf8')).packages?.length);
  console.log('PASS clean uninstall');
} finally {
  if(fixture && fixture.exitCode==null) {
    const done = once(fixture,'close',{signal:AbortSignal.timeout(3000)});
    fixture.stdin.end();await done.catch(()=>fixture.kill());
  }
  server.close();server.closeAllConnections();rmSync(temp,{recursive:true,force:true,maxRetries:4});
}
