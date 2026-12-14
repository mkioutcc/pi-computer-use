import { Type } from 'typebox';
import { Check } from 'typebox/value';
import { StringEnum } from '@earendil-works/pi-ai';
import { nativeArgs, type Args } from './native.ts';
import type { Block } from './mcp.ts';
import type { Input } from './runtime.ts';
import type { Enhancements } from './strategy.ts';

const actions = ['windows','state','click','click_pixel','set','type','key','scroll','drag','drag_segments','bring_to_front'] as const;
const str = (maxLength:number) => Type.Optional(Type.String({maxLength}));
const int = (minimum:number,maximum:number) => Type.Optional(Type.Integer({minimum,maximum}));
const coord = int(0,65535);
const options = {
  region: Type.Optional(Type.Array(Type.Integer({minimum:0,maximum:65535}),{minItems:4,maxItems:4})),
  verify:Type.Optional(Type.Boolean()), settle_ms:int(0,2000), max_image_dimension:int(0,16384),
  fast:Type.Optional(Type.Boolean()), precision:Type.Optional(Type.Boolean()),
};
const enhancements=Type.Object(options,{additionalProperties:false});
const inputFields=Type.Object({
  ...options, filter:str(200), query:str(500), text:str(16000), key:str(64), route_key:str(80),
  points:Type.Optional(Type.Array(Type.Array(Type.Integer({minimum:0,maximum:65535}),{minItems:2,maxItems:2}),{minItems:2,maxItems:65})),
  element:int(0,Number.MAX_SAFE_INTEGER), x:coord,y:coord,toX:coord,toY:coord,delta:int(-30,30),
  duration_ms:int(0,10000),steps:int(0,200),timeout_ms:int(0,120000),image:Type.Optional(Type.Boolean()),
  delivery_mode:Type.Optional(Type.Union([Type.Literal('auto'),Type.Literal('background'),Type.Literal('foreground')])),
  observation:Type.Optional(Type.Union([Type.Literal('auto'),Type.Literal('pixels'),Type.Literal('both'),Type.Literal('tree')])),
},{additionalProperties:false});

// Four public fields: strict model providers otherwise fill unrelated coordinates
// with zero. Also accept the 1.1 flat spelling in existing sessions and scripts.
export const parameters = Type.Object({
  action:StringEnum([...actions]),
  target:Type.Optional(Type.String({description:'Opaque target returned by windows'})),
  snapshot:Type.Optional(Type.String({description:'Latest Pi snapshot before input'})),
  args:Type.Optional(Type.String({description:'JSON object with only relevant fields: filter, image, observation, query, timeout_ms, element, text, key, x,y,toX,toY, points:[[x,y],...], delta, duration_ms, steps, delivery_mode, region:[x,y,w,h], verify, settle_ms, precision, fast, route_key, max_image_dimension.'})),
},{additionalProperties:false});
export function prepare(raw:unknown) {
  const {action,target,snapshot,args,...rest} = (raw ?? {}) as Args;
  const values=nativeArgs(args);
  if (Object.keys(rest).some(k=>Object.hasOwn(values,k))) throw Error('參數重複，請只指定一次');
  return {action,target,snapshot,args:JSON.stringify({...rest,...values})};
}
export function parseInput(p:{action:unknown;target?:string;snapshot?:string;args?:string}): Input {
  const values = nativeArgs(p.args);
  if (!Check(inputFields,values)) throw Error('computer_use args 格式錯誤，請檢查欄位、型別與範圍');
  return {...values,action:p.action,target:p.target,snapshot:p.snapshot} as Input;
}
export function extras(raw?:string): Enhancements {
  const values=nativeArgs(raw);
  if (!Check(enhancements,values)) throw Error('cua options 格式錯誤');
  return values as Enhancements;
}

export const outputSchema = Type.Object({
  engine:Type.String(),action:Type.String(),isError:Type.Boolean(),text:Type.String(),
  target:Type.Optional(Type.String()),snapshot:Type.Optional(Type.String()),effect:Type.Optional(Type.String()),
  content:Type.Array(Type.Union([Type.Object({type:Type.Literal('text'),text:Type.String()}),
    Type.Object({type:Type.Literal('image'),data:Type.String(),mimeType:Type.String()})])),
  windows:Type.Optional(Type.Array(Type.Unknown())),native:Type.Optional(Type.Unknown()),
  elapsedMs:Type.Optional(Type.Number()),timing:Type.Optional(Type.Unknown()),visual:Type.Optional(Type.Unknown()),
  region:Type.Optional(Type.Array(Type.Number())),delivery:Type.Optional(Type.String()),
},{additionalProperties:true});
export function reply(content:Block[],details:Args,extra:Args={},isError=false) {
  const text=content.filter(b=>b.type==='text').map(b=>b.text).join('\n');
  const structuredContent = { ...details, ...extra, isError, content, text };
  return {content,details,structuredContent,isError};
}
