import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { resolve } from 'node:path';
import { register } from '../index.ts';

// Only -e e2e/trial.ts loads this adapter. Never included in the installed extension.
export default function trial(pi: ExtensionAPI) {
  const { TRIAL_ENGINE: engine, TRIAL_ID: id, TRIAL_PID: pid } = process.env;
  if ((engine !== 'codex' && engine !== 'cua') || !id?.match(/^[0-9a-f]{16}$/) || !Number(pid)) throw Error('Missing test scope');
  const title = 'Pi Desktop Trial ' + id;
  const path = 'process:' + resolve('e2e/DeskTrial.exe');
  register(pi, {
    engine, title,
    allows: w => w.title === title && (engine === 'cua' ? w.pid === Number(pid) && w.app === 'DeskTrial.exe' : w.app.toLowerCase() === path.toLowerCase()),
    ask: async p => engine === 'codex' && p._meta?.connector_id === 'computer-use' && p._meta?.riskLevel === 'low' &&
      p._meta?.tool_params?.app === 'desktrial.exe' && p.message === 'Allow Codex to use desktrial?',
  });
  let count = 0;
  pi.on('tool_call', e => {
    const a = e.input as Record<string, unknown>;
    const fields = typeof a.args==='string' ? JSON.parse(a.args || '{}') : a;
    if (++count > 19 || e.toolName !== 'computer_use' || !['windows','state','set','click','click_pixel'].includes(String(a.action)) ||
      (a.action === 'set' && fields.text !== '測試松鼠42')) return { block: true, reason: 'Outside offline trial scope. Stop.' };
  });
}
