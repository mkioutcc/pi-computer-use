import type { Input, Target, View } from './runtime.ts';
import type { Args } from './native.ts';
import type { Diff, VisualOptions } from './visual.ts';

export type Enhancements = VisualOptions & { precision?: boolean; fast?: boolean; max_image_dimension?: number };

// A dense sample every ~4 screenshot pixels, capped at the Windows driver limit.
// Never replace an explicit duration (including zero) or nonzero step count.
function precision(a: Args) {
  const length = Math.hypot(a.to_x-a.from_x, a.to_y-a.from_y);
  if (!Number.isFinite(length)) return a;
  const steps = a.steps ?? Math.min(200, Math.max(20,Math.ceil(length/4)));
  return { ...a, steps, duration_ms: a.duration_ms ?? Math.max(240, steps*6) };
}
export function tune(name: string, args: Args, opts: Enhancements) {
  // Fast batches use one end-of-batch capture; an explicit observe (even false)
  // always wins. Don't alter cursor settings, delay_ms, focus or delivery.
  if (opts.fast && name === 'run_steps' && args.observe === undefined) {
    args = {...args,observe:{include_accessibility_tree:false,include_screenshot:true}};
  }
  if (!opts.precision) return args;
  if (name === 'drag') return precision(args);
  if (name !== 'run_steps' || !Array.isArray(args.steps)) return args;
  return { ...args, steps:args.steps.map((s: Args) => {
    if (s?.tool === 'drag' && s.args) return {...s,args:precision(s.args)};
    if (s?.drag) return {...s,drag:precision(s.drag)};
    return s;
  }) };
}

// Foreground is never selected for a different window or control. Learn only
// from a stable, scoped background miss followed by an explicitly requested
// foreground success. No input is replayed, even when there was no visible change.
export class Routes {
  private readonly learned = new Map<string, 'miss' | 'foreground'>();
  clear() { this.learned.clear(); }
  private key(w: Target, i: Input, previous?: View) {
    if (!w.pid || !i.route_key || !i.region || !i.verify || i.settle_ms === 0 ||
        !['drag','drag_segments','click_pixel','scroll'].includes(i.action) || !previous?.geometry) return;
    const [left,top,width,height] = i.region;
    const points = i.action==='drag_segments' ? i.points : i.action==='drag'
      ? [[i.x,i.y],[i.toX,i.toY]] : [[i.x,i.y]];
    if (!points?.length || points.some(([x,y]) => x==null || y==null || x<left || y<top || x>=left+width || y>=top+height)) return;
    return JSON.stringify([w.pid,w.id,w.app,w.title,previous.geometry,i.action,i.route_key,i.region]);
  }
  select(w: Target, i: Input, previous?: View) {
    const key=this.key(w,i,previous);
    const mode=i.delivery_mode === 'auto'
      ? (key && this.learned.get(key)==='foreground' ? 'foreground' : 'background')
      : i.delivery_mode;
    return { key, mode };
  }
  record(route: ReturnType<Routes['select']>, diff?: Diff) {
    const {key,mode} = route;
    if (!key) return;
    if (diff?.status==='unchanged' && mode!=='foreground') this.learned.set(key,'miss');
    else if (diff?.status==='changed' && mode==='foreground' && this.learned.has(key)) this.learned.set(key,'foreground');
    else this.learned.delete(key);
    if (this.learned.size>64) this.learned.delete(this.learned.keys().next().value!);
  }
}
