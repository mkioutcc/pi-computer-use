import type { NativeTool, Result } from './mcp.ts';
import type { Target, View } from './runtime.ts';

export type Args = Record<string, any>;
export type Consent = (title: string, body: string) => Promise<boolean>;
const reads = new Set(['get_window_state','get_accessibility_tree','verify_state','zoom','debug_window_info']);
const inputs = new Set(['click','double_click','right_click','set_value','type_text','press_key','hotkey','scroll','drag','move_cursor','run_steps']);
const info = new Set(['get_guide','list_windows','list_apps','get_session','get_agent_cursor_state','get_cursor_position','get_config','get_screen_size','check_permissions','health_report']);
// Pi owns the transport/session. Browser controls are deliberately not another web automation route.
const internal = new Set(['start_session','end_session','list_sessions','set_config','get_browser_state','install_extension','install_ffmpeg','set_agent_cursor_enabled']);
export const blockedWindow = (w: Target) => /\b(cmd|powershell|pwsh|windowsterminal|conhost|chatgpt|codex|keepass\w*|1password|bitwarden|securityhealthsystray|sechealthui)\.exe$/i.test(w.app);
export const winKey = (s: string) => /(?:^|\+)(win(dows)?|meta|cmd|super|os|command)(?:_[lr])?(?:\+|$)/i.test(s.trim());
export function policy(name: string) {
  if (internal.has(name) || name.startsWith('browser_')) return 'reserved';
  if (reads.has(name)) return 'window read';
  if (inputs.has(name)) return 'window input';
  if (info.has(name)) return 'info';
  return 'confirm';
}
export function discovery(tools: Map<string, NativeTool>, name?: string) {
  if (!name) return [...tools.values()].map(t => `${t.name} [${policy(t.name)}]`).join('\n');
  const tool = tools.get(name);
  if (!tool) throw Error('此版本的 Cua 沒有 ' + name);
  return JSON.stringify({ ...tool, piPolicy: policy(name) }, null, 2);
}
export function nativeArgs(raw: unknown): Args {
  const args = typeof raw === 'string' ? JSON.parse(raw || '{}') : raw ?? {};
  if (!args || typeof args !== 'object' || Array.isArray(args)) throw Error('args 必須是原生 JSON 物件');
  return args;
}

// Inspect the whole request, including shorthand steps and their own delivery overrides.
function inspect(value: unknown, w?: Target, depth = 0): { visible: boolean; other: boolean } {
  if (!value || typeof value !== 'object') return { visible: false, other: false };
  if (depth > 32) throw Error('參數巢狀層數過多');
  const a = value as Args;
  if (Object.hasOwn(a,'session') || Object.hasOwn(a,'_session_id')) throw Error('由 Pi 共用目前的 Cua session，請省略 session');
  if ([a.key, a.modifier, ...[a.keys, a.modifiers].flat()].some(k => typeof k === 'string' && winKey(k))) throw Error('不允許 Windows 快捷鍵');
  let visible = a.delivery_mode === 'foreground' || !!a.foreground_fallback;
  let other = a.kind === 'desktop' || a.scope === 'desktop' || !!a.screenshot_out_file ||
    a.pid != null && a.pid !== w?.pid || a.window_id != null && a.window_id !== w?.id ||
    typeof a.app === 'string' || typeof a.window === 'string';
  for (const child of Object.values(a)) {
    const flags = inspect(child, w, depth + 1);
    visible ||= flags.visible; other ||= flags.other;
  }
  return { visible, other };
}

export async function authorize(name: string, args: Args, w: Target | undefined, ask: Consent) {
  const kind = policy(name);
  if (kind === 'reserved') throw Error('此工具由工作階段或瀏覽器專用工具管理');
  if (w && blockedWindow(w)) throw Error('此應用程式不允許自動化');
  const flags = inspect(args, w);
  const exact = w ? `${w.app} — ${w.title ?? ''} (pid=${w.pid}, window_id=${w.id})` : '未限定單一視窗';
  const visible = flags.visible || name === 'bring_to_front' || name === 'invoke_menu';
  if (kind !== 'confirm' && !visible && !flags.other && (kind === 'info' || w)) return;
  const reason = name === 'run_script' ? '腳本可跨視窗並切換焦點，請檢查完整程式。' : visible
    ? '允許這次切換前景、移動游標或還原視窗？' : '此原生呼叫可能超出目前視窗或改變系統狀態。';
  const body = `${reason}\n${exact}\n${JSON.stringify(args, null, 2)}`.replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g,' ');
  if (!await ask('Cua · ' + name, body)) throw Error('未獲授權，未派送；請停止，勿更換工具重試');
}

// Allow native timing budgets to finish; do not impose a 45 s ceiling on 120 s scripts or long batches.
export function budget(name: string, args: Args) {
  const ms = (x: unknown) => typeof x === 'number' && Number.isFinite(x) && x > 0 ? x : 0;
  let total = ms(args.timeout_ms) + ms(args.observe?.timeout_ms);
  if (name === 'run_steps' && Array.isArray(args.steps)) {
    for (const step of args.steps) {
      const a = step?.args ?? step?.drag ?? step;
      total += ms(args.delay_ms) + ms(a?.duration_ms) + ms(step?.timeout_ms) +
        (step?.wait_for ? ms(step.wait_for.timeout_ms) || 5000 : 0) +
        (Array.isArray(step?.expect) ? step.expect.reduce((sum: number, p: any) => sum + (ms(p?.timeout_ms) || 2000), 0) : 0) +
        (a?.name || a?.role ? 3000 : 0);
    }
  }
  return Math.min(2_147_483_647, Math.ceil(Math.max(45000, total + 15000)));
}

export function outcome(name: string, r: Result) {
  const data = r.structuredContent;
  if (name === 'run_steps' && data?.failed_step != null) return data.steps?.some((s: Args) => s.ok) ? 'partial' : 'failed';
  if (['refused','partial','suspected_noop'].includes(data?.effect)) return data.effect as string;
  if (r.isError || data?.ok === false) return 'failed';
  if (name === 'verify_state') return data?.status === 'satisfied' ? 'verified' : data?.status ?? 'unknown';
  if (name === 'run_steps' && data?.observation?.ok === false) return 'dispatched_observation_failed';
  if (reads.has(name) || info.has(name)) return 'observed';
  if (data?.effect === 'confirmed' || data?.effect === 'verified') return 'driver_confirmed';
  return 'dispatched_unverified';
}

export function viewOf(state: Args, r: Result, tree: string): View {
  const images = r.content.filter(v => v.type === 'image');
  const partial = state.truncated || state.elements_complete === false || state.degraded_reason;
  const warnings = [partial && 'UIA 不完整，缺少元素不代表不存在。可用 state + observation=pixels，或縮小 query、調高 timeout_ms。',
    state.screenshot_error && '截圖失敗：' + JSON.stringify(state.screenshot_error),
    state.screenshot_frame_valid === false && '截圖座標已失效，請重新觀察。'].filter(Boolean);
  return { tree: [...warnings,tree].join('\n'), images, cua:true, snapshot: state.tree_markdown != null || state.elements || state.tree_diff != null ? state.snapshot_id : undefined,
    capture: state.screenshot_frame_valid === false ? undefined : state.capture_id, partial: !!partial };
}
