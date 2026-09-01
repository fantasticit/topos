/**
 * 子代理与团队成员的**沙箱模式**：断言落在 `createToolSuite(...).policy.mode` 上。
 *
 * 为什么不是 `config.deploymentMode`：那是**配置字段**，不是判据。真正决定
 * 「沙箱接缝调不调」的是 `resolveSandboxPolicy` 解出来的 `policy.mode`，而它的
 * 优先级是 **`approvedMode` > `sessionMode` > `deploymentMode`**——只覆盖最低的那一档，
 * 上面两档顺着 `...base` 漏下来时，`deploymentMode` 那条断言照绿，策略却是父代理的。
 *
 * 实测过的形态：用户选 `danger-full-access` → 宿主同时写 `deploymentMode` 与
 * `approvedMode`（`topos-host/src/run-driver.ts`）→ 派一个声明为 `read-only` 的专家 →
 * 它解析出来的 `policy.mode` 是 `danger-full-access`，`isUnrestricted` 为真，
 * 沙箱接缝根本不被调用。而仓里自带的四个只读专家工具表里都有 `Bash`。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { memberAgentConfig } from '@/member';
import { childAgentConfig } from '@topos/plugin-subagent';
import { createToolSuite } from '@core/composition/tools';
import type { AgentConfig } from '@core/composition/agent';
import { SandboxUnavailableError, type SandboxSeam } from '@core/exec/index';
import type { ResolvedExpert } from '@core/expert/types';
import type { TeamConfig } from '@/types';

import { makeAgentFixture, type AgentFixture } from './support/agent-fixture';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

const READ_ONLY_EXPERT: ResolvedExpert = {
  name: 'scout',
  description: '只读调研',
  toolNames: ['Read', 'Glob', 'Grep'],
  tier: 'fast',
  mode: 'read-only',
};

const TEAM: TeamConfig = {
  name: 'delivery',
  description: '交付团队',
  leader: 'planner',
  members: [{ name: '审阅', expert: 'reviewer' }],
  charter: '把这次交付做完',
};

/**
 * **父运行的真实形态**：宿主每次运行都同时写 `deploymentMode` 与 `approvedMode`
 * （两行都是 `submit.sandboxMode`），会话模式同样可能有值。三档全给，才测得出
 * 「只覆盖最低那一档」的漏。
 */
const FULL_ACCESS_BASE = {
  modelName: 'test-model',
  deploymentMode: 'danger-full-access',
  approvedMode: 'danger-full-access',
  sessionMode: 'danger-full-access',
  requiredEnforcement: 'full',
  bashTool: true,
  platform: 'win32',
  shell: ['C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', '-Command'],
  systemPrompt: false,
  team: { actor: { team: 'delivery', role: 'leader' }, config: TEAM },
} as unknown as AgentConfig;

const UNAVAILABLE_SANDBOX: SandboxSeam = {
  confine() {
    throw new SandboxUnavailableError(['windows-acl']);
  },
};

describe('继承下来的沙箱模式：专家/成员的声明必须是最终判据', () => {
  it('只读子代理在全权限父运行里，解析出来的策略仍是只读', async () => {
    fixture = await makeAgentFixture({ attempts: [] });

    const child = childAgentConfig(FULL_ACCESS_BASE, READ_ONLY_EXPERT);
    const suite = createToolSuite(fixture.run, child);

    // 对照：父运行确实是全权限的——不然这条断言测的是"本来就只读"。
    expect(createToolSuite(fixture.run, FULL_ACCESS_BASE).policy.mode).toBe('danger-full-access');
    expect(suite.policy.mode).toBe('read-only');
  });

  it('缺省（不可写）成员在全权限团长运行里，解析出来的策略仍是只读', async () => {
    fixture = await makeAgentFixture({ attempts: [] });

    const config = memberAgentConfig(
      FULL_ACCESS_BASE,
      TEAM.members[0] as never,
      READ_ONLY_EXPERT,
      {},
    );
    const suite = createToolSuite(fixture.run, config);

    expect(suite.policy.mode).toBe('read-only');
  });

  it('子代理收窄为只读后，沙箱不可用就不再暴露 PowerShell', async () => {
    fixture = await makeAgentFixture({ attempts: [], sandbox: UNAVAILABLE_SANDBOX });

    const child = childAgentConfig(FULL_ACCESS_BASE, READ_ONLY_EXPERT);
    const names = createToolSuite(fixture.run, child).tools.map((tool) => tool.name);

    expect(names).not.toContain('PowerShell');
  });

  it('团队成员收窄为只读后，沙箱不可用就不再暴露 PowerShell', async () => {
    fixture = await makeAgentFixture({ attempts: [], sandbox: UNAVAILABLE_SANDBOX });

    const config = memberAgentConfig(
      FULL_ACCESS_BASE,
      TEAM.members[0] as never,
      READ_ONLY_EXPERT,
      {},
    );
    const names = createToolSuite(fixture.run, config).tools.map((tool) => tool.name);

    expect(names).not.toContain('PowerShell');
  });
});
