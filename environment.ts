import { execFile } from 'node:child_process';
import { readFile, readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, delimiter, isAbsolute, join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { promisify } from 'node:util';
import { parse } from 'smol-toml';
import { Mcp, type Launch } from './mcp.ts';

const run = promisify(execFile);
const home = homedir();
const pipeRoot = '\\\\.\\pipe\\';
const sessionEnv = () => Object.fromEntries(Object.entries(process.env).filter(([k]) =>
  /^(systemroot|windir|localappdata|appdata|temp|tmp|userprofile|path|comspec|programfiles|programdata|homedrive|homepath|username|systemdrive)$/i.test(k)));
const isFile = async (file: string) => (await stat(file).catch(() => undefined))?.isFile() ?? false;

export const cuaInstall = '安裝 Cua Driver：https://cua.ai/docs/cua-driver 。安裝後重開 Pi，執行 /computer-use doctor，再用 /computer-use cua。';
export const skyInstall = '未安裝 Codex App（選用）：https://developers.openai.com/codex/app/windows/ 。安裝後開啟 App、啟用 Computer Use，再用 /computer-use codex。';
export class MissingDriver extends Error {}
export class SetupRequired extends Error {}
export async function cuaConfig(): Promise<Launch> {
  const override = process.env.CUA_DRIVER_PATH;
  const standard = [process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Programs'), process.env.ProgramFiles];
  const paths = (process.env.PATH ?? '').split(delimiter).map(dir => dir.trim().replace(/^"|"$/g, ''));
  // Never implicitly search the project directory or use shell wrappers.
  const candidates = override ? [override] : [
    ...standard.flatMap(dir => dir ? [join(dir, 'Cua/cua-driver/bin/cua-driver.exe')] : []),
    ...paths.filter(dir => isAbsolute(dir) && resolve(dir).toLowerCase() !== process.cwd().toLowerCase())
      .map(dir => join(dir, 'cua-driver.exe')),
  ];
  for (const command of new Set(candidates)) {
    if (!isAbsolute(command) || !/\.exe$/i.test(command) || !await isFile(command)) continue;
    const shared = (await readdir(pipeRoot)).includes('cua-driver');
    return { command, args: shared ? ['mcp', '--socket', pipeRoot + 'cua-driver'] : ['mcp'], env: sessionEnv(), cwd: home };
  }
  if (override) throw new SetupRequired('CUA_DRIVER_PATH 必須是有效的 .exe 絕對路徑。請修正或移除該變數後重啟 Pi。');
  throw new MissingDriver('未找到 cua-driver.exe。' + cuaInstall);
}

// Match the actual registered Store package rather than assuming a drive or a version.
async function appPackage(signal?: AbortSignal) {
  const ps = join(process.env.SystemRoot!, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const script = `$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[Text.Encoding]::UTF8; $p=Get-AppxPackage -Name OpenAI.Codex | Where-Object PackageFamilyName -eq 'OpenAI.Codex_2p2nqsd0c76g0' | Select-Object -First 1; if($p){$app=(Get-AppxPackageManifest $p).Package.Applications.Application | Where-Object Id -eq 'App' | Select-Object -First 1; @{root=$p.InstallLocation;version=$p.Version.ToString();exe=$app.Executable} | ConvertTo-Json -Compress}`;
  const { stdout } = await run(ps, ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, signal, timeout: 12000 });
  if (!stdout.trim()) return;
  const app: { root: string; version: string; exe: string } = JSON.parse(stdout.trim());
  if (!isAbsolute(app.root) || !/^app[\\/](ChatGPT|Codex)\.exe$/i.test(app.exe)) throw Error('無法辨識 App 套件，請檢查版本');
  return { ...app, launcher: join(app.root, app.exe), repl: join(app.root, 'app/resources/cua_node/bin/node_repl.exe') };
}

// Check availability before prompting to switch engines. Never start an app during discovery.
export async function requireCodex(missingCua: boolean, signal?: AbortSignal) {
  const app = await appPackage(signal);
  if (!app) throw new SetupRequired(missingCua
    ? '沒有可用的桌面引擎，安裝其中一種即可。\n' + cuaInstall + '\n' + skyInstall
    : skyInstall + ' 或改用 /computer-use cua。');
  return app;
}

type App = NonNullable<Awaited<ReturnType<typeof appPackage>>>;
async function skyConfig(app: App) {
  const cwd = process.env.CODEX_HOME || join(home, '.codex');
  if (!isAbsolute(cwd)) throw Error('CODEX_HOME 必須是絕對路徑');
  const file = join(cwd, 'config.toml');
  if (!await isFile(file)) return;
  let config;
  try { config = parse(await readFile(file, 'utf8')) as any; }
  catch { throw Error('無法解析 Codex config.toml'); }
  const server = config.mcp_servers?.node_repl;
  if (server?.enabled === false || config.plugins?.['computer-use@openai-bundled']?.enabled === false) throw Error('Computer Use 或 node_repl 已停用');
  if (!server || typeof server.command !== 'string' || !isAbsolute(server.command) || server.args?.length ||
      resolve(server.command).toLowerCase() !== resolve(app.repl).toLowerCase() || !await isFile(app.repl)) return;
  const env: NodeJS.ProcessEnv = { ...sessionEnv(), ...server.env };
  const pipe = env.SKY_CUA_NATIVE_PIPE_DIRECTORY;
  if (env.SKY_CUA_NATIVE_PIPE !== '1' || !pipe?.startsWith(pipeRoot + 'codex-computer-use-')) return;
  const version = env.BROWSER_USE_CODEX_APP_VERSION;
  if (!version || !/^\d+(?:\.\d+)+$/.test(version)) throw Error('無法辨識 Computer Use 文件版本');
  const root = join(cwd, 'plugins/cache/openai-bundled/computer-use', version);
  const files = ['skills/computer-use/SKILL.md', 'docs/guidance.md', 'docs/confirmations.md'];
  const docs = files.map(file => join(root, file));
  const ready = (await readdir(pipeRoot)).includes(basename(pipe));
  return { launch: { command: app.repl, args: [], env, cwd }, docs, ready };
}

export async function startSky(allowLaunch: () => Promise<boolean>, signal?: AbortSignal) {
  const app = await requireCodex(false, signal);
  const active = await skyConfig(app);
  if (active?.ready) return active;
  signal?.throwIfAborted();
  if (!await allowLaunch()) throw Error('未啟動 ChatGPT，請先開啟 App');
  const ps = join(process.env.SystemRoot!, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const script = `$ErrorActionPreference='Stop'; $exe=$env:PI_DESKTOP_LAUNCHER; if (!(Get-Process -Name ChatGPT,Codex -ErrorAction SilentlyContinue | Where-Object Path -eq $exe)) {Start-Process -FilePath $exe -WindowStyle Minimized}`;
  await run(ps, ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, signal, timeout: 12000, env: { ...sessionEnv(), PI_DESKTOP_LAUNCHER: app.launcher } });
  const until = Date.now() + 30000;
  do {
    await wait(500, undefined, { signal });
    const ready = await skyConfig(app);
    if (ready?.ready) return ready;
  } while (Date.now() < until);
  throw Error('ChatGPT Computer Use 未就緒，請確認外掛、登入及原生服務');
}

export const cuaTools = ['list_windows', 'get_window_state', 'run_steps', 'end_session'];
async function checkCua(signal: AbortSignal) {
  const cfg = await cuaConfig();
  const { stdout } = await run(cfg.command, ['--version'], { cwd: cfg.cwd, env: cfg.env, windowsHide: true, signal, timeout: 4000 });
  const client = new Mcp(cfg, async () => false);
  try {
    await client.init(cuaTools, signal);
    return `Cua Driver ${stdout.match(/\d+\.\d+\.\d+/)?.[0] ?? ''} · MCP 可用（${cfg.args.length > 1 ? '共用服務' : '獨立程序'}）`;
  } finally { await client.close(); }
}
async function checkSky(signal: AbortSignal) {
  const app = await appPackage(signal);
  if (!app) return skyInstall;
  const sky = await skyConfig(app);
  const label = `Codex App ${app.version}`;
  if (!sky) return `${label} · 尚無相符的 Sky 設定，請開啟 App 並確認 Computer Use 外掛`;
  const docs = await Promise.all(sky.docs.map(isFile));
  return `${label} · Sky 文件${docs.every(Boolean) ? '齊全' : '缺失'} · 原生管道${sky.ready ? '存在' : '未就緒'}`;
}
export async function diagnose(skillLoaded: boolean, signal?: AbortSignal) {
  if (process.platform !== 'win32') return '目前僅支援 Windows 原生 Pi，不支援 WSL。';
  const timeout = AbortSignal.timeout(15000);
  const stop = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const [cua, sky] = await Promise.allSettled([checkCua(stop), checkSky(stop)]);
  return [
    cua.status === 'fulfilled' ? cua.value : 'Cua MCP：' + String(cua.reason?.message ?? cua.reason).slice(0, 350),
    ...(cua.status === 'fulfilled' ? [skillLoaded ? 'cua-driver Skill：Pi 已列出' : 'Pi 未列出選用 Skill：檢查技能指令或執行 cua-driver skills install 後 /reload'] : []),
    sky.status === 'fulfilled' ? sky.value : `Codex（選用）：${String(sky.reason).slice(0,180)}`,
    ...(cua.status === 'rejected' && cua.reason instanceof MissingDriver && sky.status === 'fulfilled'
      ? [sky.value === skyInstall ? '尚無桌面引擎，安裝其中一種即可。' : '可單獨使用 /computer-use codex，不必安裝 Cua。'] : []),
    '未讀取視窗、啟動 App 或測試輸入權限。',
  ].join('\n');
}
