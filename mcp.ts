import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';

export type Form = (params: any, signal: AbortSignal) => Promise<boolean>;
export type Block = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string };
export type Result = { content: Block[]; structuredContent?: any; isError?: boolean };
export type NativeTool = { name: string; description?: string; inputSchema: { properties?: Record<string, unknown> } };
export type Launch = { command: string; args: string[]; env: NodeJS.ProcessEnv; cwd: string };

// One in-flight request: both native runtimes carry mutable snapshot state.
export class Mcp {
  private child: ChildProcessWithoutNullStreams;
  readonly tools = new Map<string, NativeTool>();
  private seq = 0;
  private buffer = '';
  private pending?: { id: number; resolve: (value: any) => void; reject: (e: Error) => void; signal: AbortSignal };
  private failure?: Error;
  private form: Form;
  constructor(launch: Launch, form: Form) {
    this.form = form;
    this.child = spawn(launch.command, launch.args, { cwd: launch.cwd, env: launch.env, windowsHide: true, stdio: 'pipe' });
    this.child.stderr.resume();
    this.child.on('error', e => this.fail(e));
    this.child.stdin.on('error', e => this.fail(e));
    this.child.on('close', code => this.fail(new Error(`MCP 已離線 (${code})`)));
    this.child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      if (this.failure) return;
      this.buffer += chunk;
      if (this.buffer.length > 32 * 1024 * 1024) return this.fail(new Error('MCP frame 過大'));
      let end: number;
      while ((end = this.buffer.indexOf('\n')) >= 0) {
        const line = this.buffer.slice(0, end).trim();
        this.buffer = this.buffer.slice(end + 1);
        if (line) {
          try { this.message(JSON.parse(line)); }
          catch { return this.fail(new Error('MCP 回應格式錯誤')); }
        }
      }
    });
  }
  get alive() { return !this.failure && this.child.exitCode == null && this.child.stdin.writable; }
  private fail(error: Error) {
    this.failure ??= error;
    this.pending?.reject(error);
  }
  private send(body: object) {
    if (this.alive) this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...body }) + '\n');
  }
  private message(m: any) {
    if (m.id == null) return;
    const p = this.pending;
    if (m.method === 'ping') return this.send({ id: m.id, result: {} });
    if (m.method === 'elicitation/create' && p) {
      const schema = m.params?.requestedSchema;
      // Do not synthesize form values, persist grants, or accept URL prompts.
      const simple = (m.params?.mode ?? 'form') === 'form' && schema?.type === 'object' &&
        !Object.keys(schema.properties ?? {}).length && !schema.required?.length;
      const answer = simple ? this.form(m.params, p.signal) : Promise.resolve(false);
      void answer.catch(() => false).then(ok => {
        if (this.pending === p && !p.signal.aborted) this.send({ id: m.id, result: ok ? { action: 'accept', content: {} } : { action: 'cancel' } });
      });
      return;
    }
    if (m.method) return this.send({ id: m.id, error: { code: -32601, message: 'Unsupported request' } });
    if (m.id !== p?.id || !p) return;
    if (m.error) p.reject(new Error(String(m.error.message).slice(0, 600)));
    else p.resolve(m.result);
  }
  private async request(method: string, params: object, signal?: AbortSignal, timeout = 45000) {
    if (!this.alive || this.pending) throw this.failure ?? new Error('MCP 忙碌或已關閉');
    const id = ++this.seq;
    const limit = AbortSignal.timeout(timeout);
    const stop = signal ? AbortSignal.any([signal, limit]) : limit;
    stop.throwIfAborted();
    const cancel = () => {
      this.send({ method: 'notifications/cancelled', params: { requestId: id } });
      this.fail(new Error(signal?.aborted ? '操作已取消' : 'MCP 逾時 (' + timeout + ' ms)'));
      this.child.stdin.end();
    };
    try {
      return await new Promise<any>((resolve, reject) => {
        this.pending = { id, resolve, reject, signal: stop };
        stop.addEventListener('abort', cancel, { once: true });
        this.send({ id, method, params });
      });
    } finally {
      stop.removeEventListener('abort', cancel);
      this.pending = undefined;
    }
  }
  async init(required: string[], signal?: AbortSignal) {
    await this.request('initialize', { protocolVersion: '2025-06-18', clientInfo: { name: 'pi-computer-use', version: '1.2.0' }, capabilities: { elicitation: {} } }, signal);
    this.send({ method: 'notifications/initialized' });
    let cursor: string | undefined;
    do {
      const page = await this.request('tools/list', { cursor }, signal);
      for (const tool of page.tools) this.tools.set(tool.name, tool);
      cursor = page.nextCursor;
    } while (cursor);
    for (const name of required) if (!this.tools.has(name)) throw new Error(`MCP 缺少 ${name}`);
  }
  call(name: string, args: object, signal?: AbortSignal, meta?: object, timeout?: number): Promise<Result> {
    return this.request('tools/call', { name, arguments: args, _meta: meta }, signal, timeout);
  }
  async close() {
    const child = this.child;
    if (child.exitCode != null || child.signalCode != null || !child.pid) return;
    const closed = once(child, 'close').catch(() => {});
    child.stdin.end();
    await Promise.race([closed, wait(1100, undefined, { ref: false })]);
    if (child.exitCode == null && child.signalCode == null) child.kill();
  }
}
