import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cuaConfig, cuaTools, startSky } from './environment.ts';
import { budget, outcome, viewOf, type Args } from './native.ts';
import { tune, type Enhancements } from './strategy.ts';
import { Mcp, type Block, type Form, type Launch, type Result } from './mcp.ts';

export type Engine = 'cua' | 'codex';
export type Mode = Engine | 'auto';
export type Input = Enhancements & {
  route_key?: string; points?: [number,number][];
  action: 'windows' | 'state' | 'click' | 'click_pixel' | 'set' | 'type' | 'key' | 'scroll' | 'drag' | 'drag_segments' | 'bring_to_front';
  delivery_mode?: 'background' | 'foreground' | 'auto'; observation?: 'auto' | 'pixels' | 'both' | 'tree';
  timeout_ms?: number; query?: string; duration_ms?: number; steps?: number;
  filter?: string; target?: string; snapshot?: string; image?: boolean; element?: number;
  text?: string; key?: string; x?: number; y?: number; toX?: number; toY?: number; delta?: number;
};
export type Target = { id: number; app: string; title: string; pid?: number; minimized?: boolean; onScreen?: boolean };
export type Hook = { ask: Form; allowLaunch: () => Promise<boolean> };

function decode(r: Result) {
  const text = r.content.filter(v => v.type === 'text').map(v => v.text).join('\n');
  if (r.isError) throw new Error(text.slice(0, 900) || '原生工具回報失敗');
  return text;
}
function parseSky(r: Result) { return JSON.parse(decode(r)); }
function images(r: Result): Block[] {
  return r.content.filter(v => v.type === 'image' && /^image\/(png|jpeg|webp)$/.test(v.mimeType) && v.data.length <= 9_000_000).slice(0, 3);
}
export type View = { geometry?: string; tree: string; images: Block[]; snapshot?: string; capture?: string; focused?: string; partial?: boolean; cua?: boolean; outcome?: string; changedWindow?: boolean; failed?: boolean };

export class Runtime {
  readonly engine: Engine;
  private rpc?: Mcp;
  private session = randomUUID();
  private turn?: string;
  private folder?: string;
  private instructions = '';
  private sentInstructions = false;
  private transportMs = 0;
  private calls = 0;
  resetTiming() { this.calls=0;this.transportMs=0; }
  timing(start:number) {
    return { calls:this.calls, mcpMs:Math.round(this.transportMs), localMs:Math.round(Math.max(0,performance.now()-start-this.transportMs)) };
  }
  private async timed(call:Promise<Result>) {
    const start = performance.now();this.calls++;
    try {return await call;} finally {this.transportMs+=performance.now()-start;}
  }
  takeInstructions() {
    if (this.sentInstructions) return '';
    this.sentInstructions = true;
    return this.instructions;
  }
  constructor(engine: Engine) { this.engine = engine; }
  get alive() { return this.rpc?.alive ?? false; }
  async open(hook: Hook, signal?: AbortSignal) {
    if (process.platform !== 'win32') throw new Error('此版本僅支援 Windows 主機');
    const sky = this.engine === 'codex';
    let config: Launch;
    if (sky) {
      const { launch, docs: files } = await startSky(hook.allowLaunch, signal);
      config = launch;
      const docs = await Promise.all(files.map(file => readFile(file, 'utf8')));
      this.instructions = '\nBundled Windows Computer Use instructions (read before acting). Pi has already initialized Sky in node_repl and implements its observation loop. Use computer_use only, no extra shell or REPL needed.\n' + docs.join('\n');
      this.folder = await mkdtemp(join(tmpdir(), 'pi-sky-'));
      config.env.BROWSER_USE_ROLLOUT_SESSIONS_ROOT = this.folder;
    } else config = await cuaConfig();
    signal?.throwIfAborted();
    this.rpc = new Mcp(config, hook.ask);
    await this.rpc.init(sky ? ['js', 'turn_ended'] : cuaTools, signal);
    if (sky) decode(await this.js('if (!globalThis.sky) { const { sky } = await import("@oai/sky"); globalThis.sky = sky; }', signal));
  }
  private meta() { return { 'x-codex-turn-metadata': { session_id: this.session, turn_id: this.turn, thread_source: 'pi' } }; }
  private js(code: string, signal?: AbortSignal) {
    this.turn ??= randomUUID();
    return this.timed(this.rpc!.call('js', { code, title: 'Pi Windows Computer Use' }, signal, this.meta()));
  }
  get catalog() {
    if (this.engine !== 'cua' || !this.rpc) throw Error('目前不是 Cua 連線');
    return this.rpc.tools;
  }
  async native(name: string, args: Args, signal?: AbortSignal) {
    const schema = this.catalog.get(name)?.inputSchema;
    if (!schema) throw Error('Cua 不支援 ' + name);
    const scoped = schema.properties?.session ? { ...args, session: this.session } : args;
    return this.timed(this.rpc!.call(name, scoped, signal, undefined, budget(name, args)));
  }
  async dispatch(name:string, args:Args, opts:Enhancements, signal?:AbortSignal) {
    return this.native(name,tune(name,args,opts),signal);
  }
  async windows(filter: string, signal?: AbortSignal, pid?: number): Promise<Target[]> {
    const match = filter.toLowerCase();
    if (this.engine === 'codex') {
      // Retain actual vendor window objects, never reconstruct a handle from model input.
      return parseSky(await this.js(`globalThis.piWins=(await sky.list_windows()).filter(w=>[w.app,w.title].some(s=>s?.toLowerCase().includes(${JSON.stringify(match)})));nodeRepl.write(JSON.stringify(piWins))`, signal));
    }
    const r = await this.native('list_windows', { pid }, signal);
    decode(r);
    return r.structuredContent.windows.map((w: any) => ({ id: w.window_id, pid: w.pid, title: w.title ?? '', app: w.app_name ?? '', minimized:w.minimized, onScreen:w.is_on_screen }))
      .filter((w: Target) => [w.title, w.app].some(s => s.toLowerCase().includes(match)));
  }
  async observe(w: Target, input: Input, previous?: View, signal?: AbortSignal): Promise<View> {
    if (this.engine === 'codex') {
      if (input.action === 'bring_to_front' || input.action === 'drag_segments' || input.delivery_mode === 'foreground' || input.query || input.timeout_ms || input.steps || input.duration_ms) throw Error('這些 Cua 專用參數不適用於 Sky');
      const sky = await this.skyView(w, input, previous, signal);
      return { ...sky, outcome: input.action === 'state' ? 'observed' : 'dispatched_unverified' };
    }
    const base = { pid: w.pid, window_id: w.id };
    const pixels = input.observation === 'pixels';
    const observation = {
      include_screenshot: pixels || input.observation === 'both' || (input.observation !== 'tree' && !!input.image),
      include_accessibility_tree: !pixels, timeout_ms: input.timeout_ms || undefined,
      max_image_dimension: input.max_image_dimension,
      query: pixels ? undefined : input.query || undefined,
    };
    const restore = input.action === 'bring_to_front';
    const acting = input.action !== 'state' && !restore;
    if (restore) decode(await this.native('bring_to_front', base, signal));
    const name = acting ? 'run_steps' : 'get_window_state';
    const args = acting ? { ...base, steps: cuaSteps(input, previous!), delivery_mode: input.delivery_mode,
      observe: { ...observation, since: null } } : { ...base, ...observation };
    const r = await this.dispatch(name, args, input, signal);
    const text = r.content.filter(v => v.type === 'text').map(v => v.text).join('\n');
    const out = r.structuredContent;
    const state = acting ? out?.observation?.state : out;
    const failed = !!r.isError || (acting && (!out?.ok || !out.observation?.ok));
    const status = restore ? 'activation_dispatched' : outcome(name, r);
    if (!state || state.pid !== w.pid || state.window_id !== w.id) {
      return { tree: text || '未取得同視窗觀察', images: [], outcome: status, changedWindow: true, failed: true };
    }
    return { ...viewOf(state, r, text), outcome: status, failed };
  }
  private async skyView(w: Target, i: Input, previous?: View, signal?: AbortSignal): Promise<View> {
    // Only generated operations; strings and numeric payloads always cross as JSON.
    const action = i.action === 'state' ? '' : skyAction(i, previous!);
    const r = await this.js(`{
      const chosen = piWins.find(w=>w.id===${JSON.stringify(w.id)} && w.app===${JSON.stringify(w.app)});
      if (!chosen) throw Error('Window no longer available');
      const window = ${action ? 'globalThis.piState?.window' : 'await sky.get_window({id:chosen.id,app:chosen.app})'};
      if(!window || window.id!==chosen.id || window.app!==chosen.app) throw Error('Stale window');
      globalThis.piState=null;
      ${action}
      const s=await sky.get_window_state({window,include_text:${i.observation !== 'pixels'},include_screenshot:${i.observation === 'pixels' || i.observation === 'both' || (i.observation !== 'tree' && !!i.image)}});
      globalThis.piState=s;
      nodeRepl.write(JSON.stringify({tree:s.accessibility?.tree??'',focused:s.accessibility?.focused_element,capture:s.screenshots?.[0]?.id}));
    }`, signal);
    const state = parseSky(r);
    return { ...state, images: images(r) };
  }
  async finish() {
    this.sentInstructions = false;
    const turn = this.turn;
    this.turn = undefined;
    if (!turn || !this.alive) return;
    const meta = { 'x-codex-turn-metadata': { session_id: this.session, turn_id: turn, thread_source: 'pi' } };
    decode(await this.rpc!.call('turn_ended', { hook_event_name: 'Stop', session_id: this.session, turn_id: turn }, undefined, meta, 2500));
  }
  async close() {
    try {
      if (this.engine === 'codex') await this.finish();
      else if (this.alive) decode(await this.rpc!.call('end_session', { session: this.session }, undefined, undefined, 2000));
    } finally {
      await this.rpc?.close();
      this.rpc = undefined;
      if (this.folder) await rm(this.folder, { recursive: true, force: true, maxRetries: 2 });
    }
  }
}

function cuaSteps(i: Input, v: View) {
  // Explicitly separate strokes: each native drag presses and releases. No simulated held path.
  if (i.action === 'drag_segments') {
    const points = i.points!;
    return points.slice(1).map(([toX,toY],k) => cuaStep({ ...i,action:'drag',x:points[k][0],y:points[k][1],toX,toY },v));
  }
  return [cuaStep(i,v)];
}
function cuaStep(i: Input, v: View) {
  const at = i.element == null ? { x: i.x, y: i.y, capture_id: v.capture } : { element_token: `${v.snapshot}:${i.element}` };
  switch (i.action) {
    case 'click_pixel':
    case 'click': return { tool: 'click', args: at };
    case 'set': return { tool: 'set_value', args: { ...at, value: i.text } };
    case 'type': return { tool: 'type_text', args: { text: i.text, element_token: i.element == null ? undefined : at.element_token } };
    case 'key': return { tool: 'press_key', args: { key: i.key } };
    case 'scroll': return { tool: 'scroll', args: { x:i.x, y:i.y, direction: i.delta! > 0 ? 'down' : 'up', amount: Math.abs(i.delta!) } };
    case 'drag': return { tool: 'drag', args: { from_x:i.x, from_y:i.y, to_x:i.toX, to_y:i.toY, duration_ms:i.duration_ms, steps:i.steps || undefined } };
    default: throw new Error('不支援的動作');
  }
}
function skyAction(i: Input, v: View) {
  const at = { x: i.x, y: i.y, screenshotId: v.capture };
  const call = (fn: string, args: object) => `await sky.${fn}({window,...${JSON.stringify(args)}});`;
  switch (i.action) {
    case 'click_pixel': return call('click', at);
    case 'click': return call('click', { element_index: i.element });
    case 'set': return call('set_value', { element_index: i.element, value: i.text });
    case 'type':
      if (!v.focused || i.element != null) throw new Error('Sky type 需要先檢查焦點，指定元素請改用 set');
      return call('type_text', { text: i.text });
    case 'key': return call('press_key', { key: i.key });
    case 'scroll': return call('scroll', { ...at, scrollX: 0, scrollY: i.delta! * 100 });
    case 'drag': return call('drag', { screenshotId: v.capture, from_x:i.x, from_y:i.y, to_x:i.toX, to_y:i.toY });
    default: throw new Error('不支援的動作');
  }
}
