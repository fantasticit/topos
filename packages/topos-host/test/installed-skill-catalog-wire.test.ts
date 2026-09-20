/**
 * 模型自己装完技能之后，已经连着的窗口必须立刻知道目录过期了。
 *
 * 判据落在组合根的真实工具上：宿主装配 `skill_install`，工具真的写盘，随后同一条
 * agent 通道广播目录失效。只测 `emitCatalog` 会漏掉最重要的 Wire——安装成功与广播
 * 之间根本没接上的版本照样全绿，而那正是用户撞到的现场。
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import type { ToolContext } from '@topos/core';
import { SKILL_INSTALL_CHOICES, SKILL_INSTALL_TOOL_NAME } from '@topos/plugin-skill';
import { describe, expect, it } from 'vitest';

import { hostToolsOf } from '@/run-host-tools.js';
import type { AgentEnvelope } from '@/types.js';

import { withHost } from './support.js';

async function sourceSkill(home: string, name: string): Promise<string> {
  const dir = path.join(home, 'source', name);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, 'SKILL.md'), `---\nname: ${name}\n---\n\n照着做。\n`, 'utf8');
  return dir;
}

function context(home: string): ToolContext {
  return {
    policy: {
      mode: 'workspace-write',
      workspaceRoot: path.join(home, 'workspaces', 'w1', 'files'),
    },
  } as ToolContext;
}

describe('模型安装技能后的目录失效通知', () => {
  it('安装成功才广播所属工作区，拒绝安装不广播', async () => {
    await withHost(async (host, home) => {
      const seen: AgentEnvelope[] = [];
      const stop = host.onEnvelope((envelope) => {
        seen.push(envelope);
      });
      try {
        const approved = await hostToolsOf({
          host,
          ask: async () => ({ outcome: 'answered', choiceId: SKILL_INSTALL_CHOICES.yes }),
          signal: new AbortController().signal,
          workspaceId: 'w1',
          sessionId: 's1',
          enabledCapabilities: new Set(),
        });
        const install = approved.find((tool) => tool.name === SKILL_INSTALL_TOOL_NAME);
        const installed = await install?.execute(
          { source: await sourceSkill(home, 'research-kit') },
          context(home),
        );

        expect(installed?.ok).toBe(true);
        expect(seen.filter((envelope) => envelope.type === 'catalog')).toEqual([
          { type: 'catalog', workspaceId: 'w1' },
        ]);

        const refused = await hostToolsOf({
          host,
          ask: async () => ({ outcome: 'answered', choiceId: SKILL_INSTALL_CHOICES.no }),
          signal: new AbortController().signal,
          workspaceId: 'w2',
          sessionId: 's2',
          enabledCapabilities: new Set(),
        });
        const rejectInstall = refused.find((tool) => tool.name === SKILL_INSTALL_TOOL_NAME);
        const rejected = await rejectInstall?.execute(
          { source: await sourceSkill(home, 'not-installed') },
          context(home),
        );

        expect(rejected?.ok).toBe(false);
        expect(seen.filter((envelope) => envelope.type === 'catalog')).toEqual([
          { type: 'catalog', workspaceId: 'w1' },
        ]);
      } finally {
        stop();
      }
    });
  });
});
