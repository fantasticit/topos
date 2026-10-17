import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { fileURLToPath } from 'node:url';

import { createProcessContext, openWorkspaceContext } from '@topos/core';
import type { PluginRunPreparationContext } from '@topos/plugin-node-api';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { updateMcpConfig } from '@/manage.js';
import { planMcpRunPreparation, serviceToolsAvailable, waitForMcpServices } from '@/preparation.js';
import { MCP_EXPERT_EXTENSION_KEY, mcpServiceRequirementsOf } from '@/requirements.js';

const factorySpy = vi.hoisted(() => ({ roots: [] as string[] }));
vi.mock('@/managed-client.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/managed-client.js')>();
  return {
    ...original,
    managedMcpClientFactory: (...args: Parameters<typeof original.managedMcpClientFactory>) => {
      factorySpy.roots.push(args[2]);
      return original.managedMcpClientFactory(...args);
    },
  };
});

const STDIO_FIXTURE = fileURLToPath(new URL('./fixtures/stdio-server.mjs', import.meta.url));

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const service = {
  serverId: 'research',
  name: '资料检索',
  toolPatterns: ['mcp__research__search*'],
};

async function preparationContext(overrides: Partial<PluginRunPreparationContext> = {}): Promise<{
  context: PluginRunPreparationContext;
  dispose(): void;
}> {
  const home = await mkdtemp(path.join(tmpdir(), 'topos-mcp-prepare-'));
  roots.push(home);
  const processContext = createProcessContext({ home });
  const workspace = await openWorkspaceContext(processContext, {
    userId: 'local',
    workspaceId: 'workspace',
  });
  const context = {
    workspace,
    sessionId: 'session',
    environment: {},
    input: vi.fn().mockResolvedValue({ outcome: 'answered', choiceId: 'skip' }),
    signal: new AbortController().signal,
    expertPackages: [
      {
        manifest: {
          id: 'expert-with-mcp',
          extensions: { [MCP_EXPERT_EXTENSION_KEY]: { services: [service] } },
        },
      },
    ],
    selectedExpertPackageId: 'expert-with-mcp',
    ...overrides,
  } as PluginRunPreparationContext;
  return {
    context,
    dispose() {
      workspace.dispose();
      processContext.dispose();
    },
  };
}

describe('运行前 MCP 准备', () => {
  it.each(['0', 'false', 'off', '  '])('能力开关为 %j 时不读取运行作用域', async (raw) => {
    await expect(
      planMcpRunPreparation({ environment: { TOPOS_MCP: raw } } as never),
    ).resolves.toBeUndefined();
  });

  it('所选专家没有服务需求时不创建等待任务', async () => {
    const fixture = await preparationContext({
      expertPackages: [],
      selectedExpertPackageId: 'missing',
    });
    try {
      await expect(planMcpRunPreparation(fixture.context)).resolves.toBeUndefined();
    } finally {
      fixture.dispose();
    }
  });

  it('缺少服务时请求配置，用户跳过后记住本会话已处理', async () => {
    const fixture = await preparationContext();
    try {
      const preparation = await planMcpRunPreparation(fixture.context);
      expect(preparation).toBeDefined();
      await preparation?.wait();
      expect(fixture.context.input).toHaveBeenCalledTimes(1);
      await expect(planMcpRunPreparation(fixture.context)).resolves.toBeUndefined();
    } finally {
      fixture.dispose();
    }
  });
});

describe('按需加载下的服务探测', () => {
  it('服务器折成入口工具时，探测仍按服务器报告的工具名判，不再请求配置', async () => {
    const echo = { serverId: 'research', name: '资料检索', toolPatterns: ['mcp__research__echo'] };
    const fixture = await preparationContext({
      expertPackages: [
        {
          manifest: {
            id: 'expert-with-mcp',
            extensions: { [MCP_EXPERT_EXTENSION_KEY]: { services: [echo] } },
          },
        },
      ] as never,
    });
    try {
      // 子进程以工作区根为工作目录；这里的工作区是刚开的，目录要先建出来。
      await mkdir(fixture.context.workspace.scope.root, { recursive: true });
      await updateMcpConfig(
        fixture.context.workspace.process.docs,
        () => ({
          version: 1,
          servers: [
            {
              id: 'research',
              name: '资料检索',
              enabled: true,
              toolApproval: 'ask',
              transport: 'stdio',
              command: process.execPath,
              args: [STDIO_FIXTURE],
              connectTimeoutMs: 10_000,
              callTimeoutMs: 10_000,
            },
          ],
        }),
        'local',
      );

      const preparation = await planMcpRunPreparation(fixture.context);
      await preparation?.wait();

      expect(fixture.context.input).not.toHaveBeenCalled();
      // 凭据根落在当前用户的集成目录，而不是别处。
      expect(factorySpy.roots).toEqual([
        path.join(fixture.context.workspace.process.home, 'users', 'local', 'integrations'),
      ]);
    } finally {
      fixture.dispose();
    }
  });
});

describe('任务内服务配置', () => {
  it('已有能力不请求配置；缺失时重新验证后自动继续', async () => {
    const probe = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const ask = vi.fn().mockResolvedValue({ outcome: 'answered', choiceId: 'ready' });
    await waitForMcpServices([service], { probe, ask, signal: new AbortController().signal });
    expect(probe).toHaveBeenCalledTimes(2);
    expect(ask.mock.calls[0]?.[0].configuration).toEqual({
      pluginId: MCP_EXPERT_EXTENSION_KEY,
      surfaceId: 'setup-request',
      payload: { service },
    });
    ask.mockClear();
    await waitForMcpServices([service], {
      probe: async () => true,
      ask,
      signal: new AbortController().signal,
    });
    expect(ask).not.toHaveBeenCalled();
  });

  it('配置失败继续等待，跳过只结束当前服务的等待', async () => {
    const ask = vi
      .fn()
      .mockResolvedValueOnce({ outcome: 'answered', choiceId: 'ready' })
      .mockResolvedValueOnce({ outcome: 'answered', choiceId: 'skip' });
    const probe = vi.fn().mockResolvedValue(false);
    await waitForMcpServices([service], { probe, ask, signal: new AbortController().signal });
    expect(probe).toHaveBeenCalledTimes(2);
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it('用户停止后不恢复；无人应答时不循环请求', async () => {
    const controller = new AbortController();
    const ask = vi.fn(async () => {
      controller.abort();
      return { outcome: 'cancelled' as const };
    });
    await expect(
      waitForMcpServices([service], { probe: async () => false, ask, signal: controller.signal }),
    ).rejects.toThrow();
    const unavailable = vi.fn().mockResolvedValue({ outcome: 'unavailable' });
    await waitForMcpServices([service], {
      probe: async () => false,
      ask: unavailable,
      signal: new AbortController().signal,
    });
    expect(unavailable).toHaveBeenCalledTimes(1);
  });
});

describe('专家包 MCP 扩展声明', () => {
  const parse = (value: unknown) => mcpServiceRequirementsOf({ [MCP_EXPERT_EXTENSION_KEY]: value });

  it('只读取插件自己的命名空间，缺席时为空表', () => {
    expect(parse({ services: [service] })).toEqual([service]);
    expect(mcpServiceRequirementsOf({ '@topos/plugin-example': { services: [service] } })).toEqual(
      [],
    );
  });

  it.each([
    null,
    [],
    {},
    { services: [null] },
    { services: [{ ...service, serverId: '../x' }] },
    { services: [{ ...service, name: '' }] },
    { services: [{ ...service, toolPatterns: [] }] },
    { services: [{ ...service, toolPatterns: ['mcp__other__*'] }] },
    { services: [{ ...service, toolPatterns: ['mcp__research__*search'] }] },
    { services: [{ ...service, command: 'untrusted' }] },
    { services: [service, service] },
  ])('拒绝畸形、跨命名空间或可执行的声明 %j', (value) => {
    expect(() => parse(value)).toThrow();
  });
});

describe('需求与实际工具匹配', () => {
  it('每组前缀都需要实际工具，不允许同名服务空工具通过', () => {
    const required = {
      ...service,
      toolPatterns: ['mcp__research__search*', 'mcp__research__read'],
    };
    expect(serviceToolsAvailable(required, [])).toBe(false);
    expect(serviceToolsAvailable(required, ['mcp__research__search_web'])).toBe(false);
    expect(
      serviceToolsAvailable(required, ['mcp__research__search_web', 'mcp__research__read']),
    ).toBe(true);
  });
});
