/**
 * **「Agent 运行时」那一档的档案 → 创建 Agent 时那张运行时表的候选。**
 *
 * 这一步是**两个插件的组合**发生的地方，而它发生在组合根（`@topos/app`）不在插件之间：
 * 运行时那份配置住在 `@topos/plugin-external-agent`，那张表住在 `@topos/plugin-team`，
 * 而 CLAUDE.md 只认三条横向依赖，`team → external-agent` 不在其中
 * （`openspec/changes/topos-agent-runtime/design.md` D3）。
 *
 * 抽成纯函数而不是留在钩子里：「停用的那个进没进候选」这条性质因此断言得到，
 * 不必先渲染半个应用。
 */
import { describe, expect, it } from 'vitest';

import { agentRuntimeOptionsOf } from '@/features/external-agent/application/agent-runtimes.js';
import type { ExternalProfile } from '@/features/external-agent/model/types.js';

const profiles: readonly ExternalProfile[] = [
  { id: 'codex', name: 'Codex', provider: 'codex', command: '/opt/bin/codex', enabled: true },
  {
    id: 'claude',
    name: 'Claude Code',
    provider: 'claude',
    command: '/opt/bin/claude',
    enabled: true,
    model: 'claude-opus-5',
  },
  { id: 'gemini', name: 'Gemini CLI', provider: 'gemini', command: 'gemini', enabled: false },
];

describe('运行时候选', () => {
  it('程序路径与模型原样带过去——那一页填的就是这边用的', () => {
    expect(agentRuntimeOptionsOf(profiles)).toEqual([
      { id: 'codex', name: 'Codex', provider: 'codex', command: '/opt/bin/codex' },
      {
        id: 'claude',
        name: 'Claude Code',
        provider: 'claude',
        command: '/opt/bin/claude',
        model: 'claude-opus-5',
      },
    ]);
  });

  /*
   * **停用的不进候选**：用户在那一档上关掉它，意思就是"这台机器上先别用它"。
   * 摆在创建 Agent 的候选里，建出来的 Agent 一派活就失败，而屏幕上没有一处说得出为什么。
   */
  it('停用的那个不在候选里', () => {
    expect(agentRuntimeOptionsOf(profiles).map((one) => one.id)).not.toContain('gemini');
  });

  /** **没配模型就不给这个键**：一个空串会被下游传成 `--model ""`，命令行当场报错。 */
  it('没配模型的那个不带这个键', () => {
    expect(Object.hasOwn(agentRuntimeOptionsOf(profiles)[0] ?? {}, 'model')).toBe(false);
  });
});
