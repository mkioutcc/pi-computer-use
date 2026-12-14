import { spawn, execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { homedir } from 'node:os';
import { resolve, join } from 'node:path';
import { createInterface } from 'node:readline';
import { readFileSync, mkdirSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';

const engine = process.argv[2];
if (!['cua','codex'].includes(engine)) throw Error('node e2e/run.mjs cua|codex');
const id = randomBytes(8).toString('hex');
const agent = process.env.PI_CODING_AGENT_DIR || join(homedir(), '.pi/agent');
const current = join(agent, 'install/current-version');
const version = existsSync(current) ? readFileSync(current, 'utf8').trim() : '';
const cli = process.env.PI_TEST_CLI || join(agent, 'install/releases', version, 'node_modules/@earendil-works/pi-coding-agent/dist/cli.js');
const skill = process.env.PI_TEST_SKILL || join(homedir(), '.agents/skills/cua-driver/SKILL.md');
if (!existsSync(cli) || !existsSync(skill)) throw Error('Set PI_TEST_CLI (Pi cli.js) and PI_TEST_SKILL (cua-driver SKILL.md).');
const options = [];
if (process.env.PI_TEST_EXTENSION) options.push('-e',resolve(process.env.PI_TEST_EXTENSION));
if (process.env.PI_TEST_PROVIDER) options.push('--provider',process.env.PI_TEST_PROVIDER);
if (process.env.PI_TEST_MODEL) options.push('--model',process.env.PI_TEST_MODEL);
const bin = resolve('e2e/DeskTrial.exe');
if (!existsSync(bin) || statSync(bin).mtimeMs < statSync('e2e/DeskTrial.cs').mtimeMs) execFileSync(join(process.env.SystemRoot,'Microsoft.NET/Framework64/v4.0.30319/csc.exe'),['/nologo','/target:winexe','/codepage:65001','DeskTrial.cs'],{cwd:resolve('e2e')});
const visible = process.argv[3] === '--visible';
const fixture = spawn(bin,[id],{stdio:['pipe','pipe','inherit'],env:{...process.env,DESK_TRIAL_VISIBLE:visible?'1':'0'}});
const report = { engine, version, visible, events:[], calls:[], response:'', errors:[] };
const t0 = performance.now();
const elapsed = () => Math.round(performance.now()-t0);
const lines = createInterface({ input:fixture.stdout });
lines.on('line', event => report.events.push({ event, at:elapsed() }));
const prompt = `你是 ${engine} 的獨立 Windows 桌面實測子代理。僅可用 computer_use 操作唯一全新測試視窗 Pi Desktop Trial ${id}。使用者已授權此離線視窗的測試與必要前景切換，絕不碰其他 App。已附 cua-driver 技能，若是 Codex 則 windows 會一併提供原廠文件，務必先閱讀。測試工具封裝原生 API；先用 windows，再 state。每次以最新 Pi snapshot 做一個動作，回傳含下一份觀察；不可用舊索引推測、不可用鍵盤、不要操作標題列。A：用 set 指定收件人欄內容為「測試松鼠42」（不含引號），勾加急，按登記，從最新狀態驗證成功訊息。B：取得 image=true 的新截圖，從像素找出橘色色塊並以 click_pixel 點擊 (x,y 相對截圖)，確認選色，再按 +1 兩次，按確認。每次點擊都要根據最新狀態，最後驗證。只能用 windows/state/click/click_pixel/set，兩任務應獨立嘗試；未知效果先讀、不可盲目重播，遇到拒絕或不在範圍內停止。至多 18 次呼叫。最後以繁中回報兩項結果與重試，不要猜測成功。`;
const args = [cli,'-p','--mode','json','--no-session','--no-extensions','--no-skills','--no-mcp','--no-context-files','--no-prompt-templates','--no-themes','--no-approve','--offline',...options,'-e',resolve('e2e/trial.ts'),'--append-system-prompt',skill,'--tools','computer_use','--thinking','low',prompt];
try {
  const startup = AbortSignal.timeout(6000);
  while (!report.events.some(e => e.event === 'ready')) await once(lines,'line',{signal:startup});
  const child = spawn(process.execPath,args,{windowsHide:true,env:{...process.env,TRIAL_ID:id,TRIAL_PID:String(fixture.pid),TRIAL_ENGINE:engine},stdio:['ignore','pipe','pipe']});
  const closed=once(child,'close');
  const timeout=setTimeout(()=>{report.errors.push('agent timeout');child.kill();},210000);
  const calls = new Map();
  let diagnostic = '';
  child.stderr.on('data',s=>{diagnostic=(diagnostic+s).slice(-1500)});
  for await (const line of createInterface({input:child.stdout})) {
    let v; try {v=JSON.parse(line)} catch {continue}
    if(v.type==='tool_execution_start') calls.set(v.toolCallId,{action:v.args.action,at:elapsed(),element:v.args.element,x:v.args.x,y:v.args.y});
    if(v.type==='tool_execution_end') {
      const call=calls.get(v.toolCallId)??{};
      const text=v.result?.content?.filter(x=>x.type==='text').map(x=>x.text).join('\n')??'';
      const images=v.result?.content?.filter(x=>x.type==='image')??[];
      const result={...call,ms:v.durationMs,engine:v.result?.details?.engine,error:!!v.isError,images:images.length,verified:text.match(/登記成功|確認成功|橘色 × [012]/g)??[]};
      if(v.isError) result.message=text.slice(0,400);
      report.calls.push(result);console.log(result);
    }
    if(v.type==='message_end' && v.message?.role==='assistant') {
      report.model=v.message.model;
      if(v.message.errorMessage) report.errors.push(v.message.errorMessage.slice(0,350));
      const msg=v.message.content?.filter(x=>x.type==='text').map(x=>x.text).join('');
      if(msg) report.response=msg.slice(-900);
    }
    if(v.type==='auto_retry_start') {report.errors.push('model retry');child.kill()}
  }
  report.exit=(await closed)[0];clearTimeout(timeout);
  if(!report.calls.length)console.error(diagnostic);
} finally {
  report.wallMs=elapsed();fixture.stdin.end();
  if(fixture.exitCode==null) await Promise.race([once(fixture,'close'),wait(1800,undefined,{ref:false})]);
  if(fixture.exitCode==null)fixture.kill();
  report.toolMs=Math.round(report.calls.reduce((acc,c)=>acc+(c.ms??0),0));
  report.success=report.exit===0 && !report.errors.length && ['A:pass','B:pass'].every(x=>report.events.some(e=>e.event===x)) &&
    ['登記成功','確認成功'].every(text=>report.calls.some(c=>c.engine===engine && !c.error && c.verified.includes(text)));
  mkdirSync('e2e-report',{recursive:true});writeFileSync(`e2e-report/${engine}-${id}.json`,JSON.stringify(report,null,2));
  console.log(JSON.stringify({...report,calls:report.calls.length}));
  if(!report.success)process.exitCode=1;
}
