/**
 * 模型优先引擎路径的提交（P1-g 之后外部 Agent 唯一的用户直发入口）：与 `session.submit` 带
 * `modelSelection: { kind: 'engine' }` 落到宿主的同一组参数。档位用「完全放行」——菜单里二次确认
 * 即授权，插件不再弹授权卡，验收用例因此不必答卡。
 */
import type { ToposHost } from '@/host.js';

export const EXTERNAL_AGENT_OWNER = '@topos/plugin-external-agent';

export type ExternalEngineId = 'codex' | 'claude-cli';

export function engineSubmit(
  host: ToposHost,
  sessionId: string,
  text: string,
  engineId: ExternalEngineId = 'codex',
  model = 'sample-model',
) {
  return host.submit(
    sessionId,
    text,
    'read-only',
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    {
      owner: EXTERNAL_AGENT_OWNER,
      selection: { engineId, ref: `${engineId}:${model}`, permission: 'full' },
    },
  );
}
