/**
 * 命令工具的可用性必须按**最终解析出的运行策略**判断。
 *
 * 父运行可能显式选择完全访问，因此在本机没有沙箱时仍会装命令工具；子代理与团队成员
 * 随后会清除父运行批准，并把策略收窄为专家声明的只读或工作区可写。若工具装配只继承
 * 父运行预先算好的 `bashTool`，派生运行仍会看到 PowerShell/Bash，第一次调用才以
 * `SANDBOX_UNAVAILABLE` 终止。判据必须落在 `createToolSuite` 已解析出的最终策略上。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { createToolSuite } from '@/composition';
import { SandboxUnavailableError, type SandboxSeam } from '@/exec';

import { makeAgentFixture, type AgentFixture } from '../integration/support/agent-fixture';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

const unavailable: SandboxSeam = {
  confine() {
    throw new SandboxUnavailableError(['windows-acl']);
  },
};

function commandNames(one: AgentFixture, deploymentMode: 'read-only' | 'danger-full-access') {
  return createToolSuite(one.run, {
    deploymentMode,
    requiredEnforcement: 'full',
    bashTool: true,
    platform: 'win32',
    shell: ['C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', '-Command'],
  }).tools.map((tool) => tool.name);
}

describe('派生运行的命令能力按最终策略收口', () => {
  it('沙箱不可用时，受限运行不向模型暴露 PowerShell', async () => {
    fixture = await makeAgentFixture({ attempts: [], sandbox: unavailable });

    expect(commandNames(fixture, 'read-only')).not.toContain('PowerShell');
  });

  it('显式完全访问不经沙箱，仍保留 PowerShell', async () => {
    fixture = await makeAgentFixture({ attempts: [], sandbox: unavailable });

    expect(commandNames(fixture, 'danger-full-access')).toContain('PowerShell');
  });
});
