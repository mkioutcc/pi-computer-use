import { PNG } from 'pngjs';
import { decode as decodeJPEG } from 'jpeg-js';
import { setTimeout as wait } from 'node:timers/promises';
import type { Block } from './mcp.ts';
import type { View } from './runtime.ts';

export type Region = [number, number, number, number];
type Frame = { width: number; height: number; data: Uint8Array };
export type Diff = { status: 'changed' | 'unchanged' | 'unstable' | 'unknown'; region?: Region;
  changedPixels?: number; bounds?: Region; samples?: number; reason?: string };

// Compare only frames from the selected window. Never expose an uncropped fallback
// when a caller requested a smaller region, or treat a missing image as no change.
function frame(view: View): Frame {
  const image = view.images[0];
  if (view.images.length !== 1 || image?.type !== 'image' || !view.capture) throw Error('需要單一可定位的視窗截圖');
  const buf = Buffer.from(image.data,'base64');
  if (image.mimeType === 'image/jpeg') return decodeJPEG(buf, {maxResolutionInMP:16, maxMemoryUsageInMB:192});
  if (image.mimeType !== 'image/png' || buf.length < 24 || buf.readUInt32BE(16) * buf.readUInt32BE(20) > 16_000_000) throw Error('截圖格式或尺寸不支援區域處理');
  return PNG.sync.read(buf);
}
function rect(im: Frame, region?: Region): Region {
  const [x,y,w,h] = region ?? [0,0,im.width,im.height];
  if (x < 0 || y < 0 || w <= 0 || h <= 0 || x+w > im.width || y+h > im.height) throw Error(`區域超出截圖 ${im.width}×${im.height}`);
  return [x,y,w,h];
}
function crop(im: Frame, region: Region): Block {
  const [x,y,width,height] = rect(im,region);
  const dst = new PNG({width,height});
  for (let row=0;row<height;row++) {
    const start = ((row+y)*im.width+x)*4;
    dst.data.set(im.data.subarray(start,start+width*4),row*width*4);
  }
  return {type:'image',mimeType:'image/png',data:PNG.sync.write(dst,{deflateLevel:3}).toString('base64')};
}
export function compare(a: Frame, b: Frame, region?: Region): Diff {
  if (a.width !== b.width || a.height !== b.height) return {status:'unknown',reason:'截圖尺寸或縮放已變更'};
  const area = rect(a,region);
  const [x,y,w,h] = area;
  let left=x+w,top=y+h,right=-1,bottom=-1,changedPixels=0;
  for (let row=y;row<y+h;row++) {
    let k = (row*a.width+x)*4;
    for (let col=x;col<x+w;col++,k+=4) {
      // Ignore minor antialiasing / JPEG noise. A visible change is not proof of task completion.
      if (Math.abs(a.data[k]-b.data[k])<24 && Math.abs(a.data[k+1]-b.data[k+1])<24 && Math.abs(a.data[k+2]-b.data[k+2])<24) continue;
      changedPixels++;
      left=Math.min(left,col);top=Math.min(top,row);right=Math.max(right,col);bottom=Math.max(bottom,row);
    }
  }
  if (!changedPixels) return {status:'unchanged',changedPixels,region:area};
  return {status:'changed',changedPixels,region:area,bounds:[left,top,right-left+1,bottom-top+1]};
}

export type VisualOptions = { region?: Region; verify?: boolean; settle_ms?: number };
export function checkBaseline(before: View | undefined, opts: VisualOptions) {
  if (!before) throw Error('verify 需要同一視窗最新截圖，請先 state + image');
  const im = frame(before);
  rect(im,opts.region);
  return im;
}
export async function analyze(view: View, opts: VisualOptions, before: Frame | undefined,
  sample: () => Promise<View>, signal?: AbortSignal) {
  let diff: Diff | undefined;
  if (!opts.region && !before) return { images:view.images, diff };
  try {
    let current = frame(view);
    if (before) {
      diff = compare(before,current,opts.region);
      const timeout = opts.settle_ms ?? 300;
      const until = performance.now()+timeout;
      let samples=1;
      if (timeout && diff.status !== 'unknown') {
        let stable=false;
        // Only re-observe, never re-dispatch input. A no-change result gets the full grace period.
        while (performance.now() < until && samples < 8) {
          await wait(Math.min(70,Math.max(1,until-performance.now())),undefined,{signal});
          const fresh = await sample();
          samples++;
          if (fresh.failed || fresh.changedWindow) throw Error('無法穩定取得同一視窗');
          const next = frame(fresh);
          stable = compare(current,next,opts.region).status === 'unchanged';
          current = next;
          // The new image is the only valid coordinate frame. Pixels-only reads preserve Cua UIA tokens.
          view.images = fresh.images; view.capture = fresh.capture; view.geometry=fresh.geometry;
          if (fresh.snapshot || !fresh.cua) {
            // A full read invalidates the original row tokens. Keep the dispatch report, not the old tree.
            const report = view.tree.match(/^run_steps:[\s\S]*?(?=observation:|window_id=)/)?.[0] ?? '';
            view.tree = report + fresh.tree;
            view.snapshot=fresh.snapshot;view.focused=fresh.focused;view.partial=fresh.partial;
          }
          diff = compare(before,current,opts.region);
          if (diff.status === 'unknown' || (stable && diff.status === 'changed')) break;
        }
        if (!stable && diff.status !== 'unknown') diff.status='unstable';
      }
      diff.samples=samples;
    }
    return {images:opts.region ? [crop(current,opts.region)] : view.images,diff};
  } catch (e) {
    signal?.throwIfAborted();
    view.capture = undefined;
    return {images:opts.region ? [] : view.images,diff:{status:'unknown',reason:String(e).slice(0,200)} as Diff};
  }
}
