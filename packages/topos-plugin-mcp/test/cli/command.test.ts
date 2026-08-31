import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createProcessContext,
  openWorkspaceContext,
  type PluginCliCommandContext,
  type PluginCliIo as CliIo,
} from '@topos/core';
import { MCP_CLI_COMMAND, mcpCommand as executeMcp, type McpArgs } from '@/cli/index';
import { readMcpConfig, type McpConfigDoc } from '@/index';

const roots: string[] = [];
interface DispatchDeps {
  readonly io: CliIo;
  readonly homedir: string;
  readonly env: Readonly<Record<string, string>>;
  readonly readSecret?: (label: string) => Promise<string>;
  readonly readStdin?: () => Promise<string>;
  readonly isTty?: boolean;
}
function openProcess(options: {
  homedir: string;
  env: Readonly<Record<string, string>>;
  home: undefined;
}) {
  return createProcessContext({ home: path.join(options.homedir, 'data') });
}
function commandContext(deps: DispatchDeps, argv: readonly string[] = []): PluginCliCommandContext {
  return {
    argv,
    cwd: deps.homedir,
    env: deps.env,
    io: deps.io,
    services: {
      ...deps,
      now: () => 1,
      daemonHealth: () => ({
        state: 'running',
        reason: 'healthy',
        supervision: 'platform',
        pid: 1,
        lastScheduledEpochMs: 1,
      }),
      openProcess: async () => {
        const process = openProcess({ ...deps, home: undefined });
        return { process, userId: 'local', home: deps.homedir, dispose: () => process.dispose() };
      },
      openWorkspace: async () => {
        const process = openProcess({ ...deps, home: undefined });
        const workspace = await openWorkspaceContext(process, {
          userId: 'local',
          workspaceId: 'default',
          createIfMissing: true,
        });
        return {
          process,
          workspace,
          userId: 'local',
          home: deps.homedir,
          dispose() {
            runtimeProbes.workspaceDispose();
            workspace.dispose();
            process.dispose();
          },
        };
      },
    },
  };
}
function mcpCommand(command: McpArgs, deps: DispatchDeps): Promise<number> {
  const context = commandContext(deps);
  return executeMcp(command, { ...context, ...context.services });
}
async function runCli(
  argv: readonly string[],
  io: CliIo,
  deps: Omit<DispatchDeps, 'io'>,
): Promise<number> {
  return MCP_CLI_COMMAND.run(commandContext({ ...deps, io }, argv.slice(1)));
}
const probes = vi.hoisted(() => ({
  openMcpRuntime: vi.fn(),
  promptAnswer: 'masked-secret',
  promptClose: vi.fn(),
}));
const runtimeProbes = vi.hoisted(() => ({ workspaceDispose: vi.fn() }));

vi.mock('@/runtime.js', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, openMcpRuntime: probes.openMcpRuntime };
});

vi.mock('node:readline/promises', () => ({
  createInterface: ({ output }: { readonly output: NodeJS.WritableStream }) => ({
    question: async () => {
      output.write('hidden');
      return probes.promptAnswer;
    },
    close: probes.promptClose,
  }),
}));

beforeEach(() => {
  runtimeProbes.workspaceDispose.mockReset();
  probes.openMcpRuntime.mockReset();
  probes.openMcpRuntime.mockImplementation(async (config: McpConfigDoc) => ({
    servers: config.servers.map((server) => ({
      id: server.id,
      protocolVersion: '2025-06-18',
      tools: [],
    })),
    diagnostics: [],
    close: async () => undefined,
  }));
  probes.promptClose.mockReset();
});

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function fixture(options: { readonly aliasedHome?: boolean } = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'topos-mcp-cli-'));
  roots.push(root);
  let homedir = root;
  if (options.aliasedHome === true) {
    const realHome = path.join(root, 'real-home');
    homedir = path.join(root, 'home-link');
    await mkdir(realHome);
    await symlink(realHome, homedir, process.platform === 'win32' ? 'junction' : 'dir');
  }
  const out: string[] = [];
  const err: string[] = [];
  const io: CliIo = { out: (text) => out.push(text), err: (text) => err.push(text) };
  return { homedir, out, err, io };
}

async function configuredServer(homedir: string, id: string) {
  const runtime = openProcess({ home: undefined, homedir, env: {} });
  try {
    return (await readMcpConfig(runtime.docs)).servers.find((server) => server.id === id);
  } finally {
    runtime.dispose();
  }
}

describe('topos mcp', () => {
  it('TTY 秘密经遮罩输入接线，列表输出不回显秘密', async () => {
    const target = await fixture();
    const code = await runCli(
      ['mcp', 'add', 'local', '--command', 'node', '--secret', 'env:TOKEN'],
      target.io,
      {
        env: {},
        homedir: target.homedir,
        isTty: true,
        readSecret: async () => 'never-print-this',
      },
    );
    await runCli(['mcp', 'list'], target.io, { env: {}, homedir: target.homedir });

    expect(code).toBe(0);
    expect(target.out.join('\n')).not.toContain('never-print-this');
    expect(target.out.join('\n')).toContain('configured');
  });

  it('连接配置变更后重新停用', async () => {
    const target = await fixture();
    const deps = { env: {}, homedir: target.homedir };
    await runCli(['mcp', 'add', 'local', '--command', 'node'], target.io, deps);
    await runCli(['mcp', 'enable', 'local'], target.io, deps);
    await runCli(
      ['mcp', 'update', 'local', '--command', 'node', '--arg', 'server.mjs'],
      target.io,
      deps,
    );
    const runtime = openProcess({ home: undefined, homedir: target.homedir, env: {} });
    try {
      expect((await readMcpConfig(runtime.docs)).servers[0]?.enabled).toBe(false);
    } finally {
      runtime.dispose();
    }
  });

  it('已启用服务器提升为受信任时重新停用', async () => {
    const target = await fixture();
    const deps = { env: {}, homedir: target.homedir };
    await runCli(['mcp', 'add', 'local', '--command', 'node'], target.io, deps);
    await runCli(['mcp', 'enable', 'local'], target.io, deps);
    const code = await runCli(['mcp', 'trust', 'local'], target.io, deps);

    const runtime = openProcess({ home: undefined, homedir: target.homedir, env: {} });
    try {
      expect(code).toBe(0);
      expect((await readMcpConfig(runtime.docs)).servers[0]).toMatchObject({
        enabled: false,
        toolApproval: 'trusted',
      });
    } finally {
      runtime.dispose();
    }
  });

  it('秘密更新支持删除，命令行参数仍不承载秘密字面量', async () => {
    const target = await fixture();
    const deps = {
      env: {},
      homedir: target.homedir,
      isTty: true,
      readSecret: async () => 'stored-secret',
    };
    await runCli(
      ['mcp', 'add', 'local', '--command', 'node', '--secret', 'env:TOKEN'],
      target.io,
      deps,
    );
    await runCli(['mcp', 'update', 'local', '--delete-secret', 'env:TOKEN'], target.io, deps);

    const runtime = openProcess({ home: undefined, homedir: target.homedir, env: {} });
    try {
      expect((await readMcpConfig(runtime.docs)).servers[0]).not.toHaveProperty('env');
    } finally {
      runtime.dispose();
    }
  });

  it('导入文件读取或 JSON 解析失败按运行错误退出，不伪报为参数错误', async () => {
    const target = await fixture();
    const missing = path.join(target.homedir, 'missing.json');
    const readFailure = await mcpCommand(
      { kind: 'mcp', action: 'import', source: missing, replace: false },
      {
        io: target.io,
        env: {},
        homedir: target.homedir,
      },
    );
    const invalid = path.join(target.homedir, 'invalid.json');
    await writeFile(invalid, '{');
    const parseFailure = await mcpCommand(
      { kind: 'mcp', action: 'import', source: invalid, replace: false },
      {
        io: target.io,
        env: {},
        homedir: target.homedir,
      },
    );
    const usageFailure = await mcpCommand(
      { kind: 'mcp', action: 'remove', id: 'missing' },
      { io: target.io, env: {}, homedir: target.homedir },
    );

    expect(readFailure).toBe(1);
    expect(parseFailure).toBe(1);
    expect(usageFailure).toBe(2);
  });
});

describe('topos mcp 完整管理流程', () => {
  it('HTTP 配置支持三种 Bearer 更新、请求头秘密和安全开关', async () => {
    const target = await fixture();
    const deps = { env: {}, homedir: target.homedir, readStdin: async () => 'header-secret' };
    expect(
      await runCli(
        [
          'mcp',
          'add',
          'remote',
          '--url',
          'http://10.0.0.8/mcp',
          '--bearer-env',
          'MCP_BEARER',
          '--header',
          'Authorization=MCP_AUTH',
          '--secret',
          'header:X-Private',
          '--allow-insecure-http',
          '--connect-timeout',
          '5000',
          '--call-timeout',
          '30000',
        ],
        target.io,
        deps,
      ),
    ).toBe(0);
    expect(
      await runCli(
        ['mcp', 'update', 'remote', '--delete-secret', 'bearer', '--no-allow-insecure-http'],
        target.io,
        deps,
      ),
    ).toBe(0);
    expect(
      await runCli(
        ['mcp', 'update', 'remote', '--secret', 'bearer', '--secret', 'header:X-Private'],
        target.io,
        { ...deps, readStdin: async () => 'bearer-secret\nreplaced-header' },
      ),
    ).toBe(0);

    const runtime = openProcess({ home: undefined, homedir: target.homedir, env: {} });
    try {
      expect((await readMcpConfig(runtime.docs)).servers[0]).toMatchObject({
        transport: 'streamable-http',
        allowInsecureHttp: false,
        connectTimeoutMs: 5000,
        callTimeoutMs: 30000,
        bearer: { source: 'literal', value: 'bearer-secret' },
        headers: {
          Authorization: { source: 'env', name: 'MCP_AUTH' },
          'X-Private': { source: 'literal', value: 'replaced-header' },
        },
      });
    } finally {
      runtime.dispose();
    }
  });

  it('导入支持文件和标准输入，且任一条目非法时整批拒绝', async () => {
    const target = await fixture();
    const valid = path.join(target.homedir, 'mcp.json');
    await writeFile(valid, '{"mcpServers":{"from-file":{"command":"node"}}}');
    expect(
      await mcpCommand(
        { kind: 'mcp', action: 'import', source: valid, replace: false },
        { io: target.io, env: {}, homedir: target.homedir },
      ),
    ).toBe(0);
    expect(
      await mcpCommand(
        { kind: 'mcp', action: 'import', source: '-', replace: true },
        {
          io: target.io,
          env: {},
          homedir: target.homedir,
          readStdin: async () => '{"mcpServers":{"from-stdin":{"command":"node"}}}',
        },
      ),
    ).toBe(0);
    const rejected = await mcpCommand(
      { kind: 'mcp', action: 'import', source: '-', replace: false },
      {
        io: target.io,
        env: {},
        homedir: target.homedir,
        readStdin: async () =>
          '{"mcpServers":{"unsupported":{"type":"sse","url":"https://127.0.0.1/events"}}}',
      },
    );

    expect(rejected).toBe(2);
    const runtime = openProcess({ home: undefined, homedir: target.homedir, env: {} });
    try {
      expect((await readMcpConfig(runtime.docs)).servers.map((server) => server.id)).toEqual([
        'from-file',
        'from-stdin',
      ]);
    } finally {
      runtime.dispose();
    }
  });

  it('删除、停用与撤销信任均校验稳定 ID，并区分秘密输入错误', async () => {
    const target = await fixture();
    const deps = { env: {}, homedir: target.homedir };
    await runCli(['mcp', 'add', 'local', '--command', 'node'], target.io, deps);
    expect(await runCli(['mcp', 'add', 'local', '--command', 'node'], target.io, deps)).toBe(2);
    expect(await runCli(['mcp', 'update', 'missing', '--command', 'node'], target.io, deps)).toBe(
      2,
    );
    expect(
      await runCli(
        ['mcp', 'update', 'local', '--secret', 'env:TOKEN', '--delete-secret', 'env:TOKEN'],
        target.io,
        { ...deps, isTty: true, readSecret: async () => 'secret' },
      ),
    ).toBe(2);
    expect(
      await runCli(['mcp', 'update', 'local', '--secret', 'invalid'], target.io, {
        ...deps,
        isTty: true,
        readSecret: async () => 'secret',
      }),
    ).toBe(2);
    expect(
      await runCli(
        ['mcp', 'update', 'local', '--secret', 'env:A', '--secret', 'env:B'],
        target.io,
        { ...deps, readStdin: async () => 'one-line' },
      ),
    ).toBe(2);

    expect(await runCli(['mcp', 'enable', 'local'], target.io, deps)).toBe(0);
    expect(await configuredServer(target.homedir, 'local')).toMatchObject({ enabled: true });
    expect(await runCli(['mcp', 'disable', 'local'], target.io, deps)).toBe(0);
    expect(await configuredServer(target.homedir, 'local')).toMatchObject({ enabled: false });
    expect(await runCli(['mcp', 'trust', 'local'], target.io, deps)).toBe(0);
    expect(await configuredServer(target.homedir, 'local')).toMatchObject({
      enabled: false,
      toolApproval: 'trusted',
    });
    expect(await runCli(['mcp', 'untrust', 'local'], target.io, deps)).toBe(0);
    expect(await configuredServer(target.homedir, 'local')).toMatchObject({
      toolApproval: 'ask',
    });
    expect(await runCli(['mcp', 'remove', 'local'], target.io, deps)).toBe(0);
    expect(await runCli(['mcp', 'remove', 'local'], target.io, deps)).toBe(2);
  });

  it('连接测试按发现结果返回状态码，并始终关闭 MCP 运行时', async () => {
    const target = await fixture({ aliasedHome: true });
    const deps = { env: {}, homedir: target.homedir };
    await runCli(['mcp', 'add', 'local', '--command', 'node'], target.io, deps);
    const successClose = vi.fn(async () => undefined);
    const failedClose = vi.fn(async () => undefined);
    probes.openMcpRuntime
      .mockResolvedValueOnce({
        servers: [{ id: 'local', protocolVersion: '2025-11-25', tools: [] }],
        diagnostics: [],
        close: successClose,
      })
      .mockResolvedValueOnce({ servers: [], diagnostics: ['连接失败'], close: failedClose });

    expect(await runCli(['mcp', 'test', 'local'], target.io, deps)).toBe(0);
    expect(await runCli(['mcp', 'test', 'local'], target.io, deps)).toBe(1);
    expect(successClose).toHaveBeenCalledOnce();
    expect(failedClose).toHaveBeenCalledOnce();
    expect(probes.openMcpRuntime).toHaveBeenCalledWith(
      { version: 1, servers: [expect.objectContaining({ id: 'local', enabled: true })] },
      {
        workspaceRoot: expect.any(String),
        environment: {},
      },
    );
  });

  it('测试不存在的服务时仍释放已打开的工作区', async () => {
    const target = await fixture();
    const deps = { env: {}, homedir: target.homedir };
    runtimeProbes.workspaceDispose.mockReset();

    expect(await runCli(['mcp', 'test', 'missing'], target.io, deps)).toBe(2);
    expect(probes.openMcpRuntime).not.toHaveBeenCalled();
    expect(runtimeProbes.workspaceDispose).toHaveBeenCalledOnce();
  });

  it('启用前执行连接测试，失败时保持停用', async () => {
    const target = await fixture();
    const deps = { env: {}, homedir: target.homedir };
    await runCli(['mcp', 'add', 'local', '--command', 'node'], target.io, deps);
    const close = vi.fn(async () => undefined);
    probes.openMcpRuntime.mockResolvedValueOnce({
      servers: [],
      diagnostics: [{ serverId: 'local', message: '连接失败' }],
      close,
    });

    const code = await runCli(['mcp', 'enable', 'local'], target.io, deps);

    expect(code).toBe(1);
    expect(await configuredServer(target.homedir, 'local')).toMatchObject({ enabled: false });
    expect(close).toHaveBeenCalledOnce();
  });

  it('连接测试期间配置变化时拒绝启用新配置', async () => {
    const target = await fixture();
    const deps = { env: {}, homedir: target.homedir };
    await runCli(['mcp', 'add', 'local', '--command', 'node'], target.io, deps);
    let openedResolve: (() => void) | undefined;
    let finishResolve: (() => void) | undefined;
    const opened = new Promise<void>((resolve) => {
      openedResolve = resolve;
    });
    const finish = new Promise<void>((resolve) => {
      finishResolve = resolve;
    });
    probes.openMcpRuntime.mockImplementationOnce(async () => {
      openedResolve?.();
      await finish;
      return {
        servers: [{ id: 'local', protocolVersion: '2025-06-18', tools: [] }],
        diagnostics: [],
        close: async () => undefined,
      };
    });

    const enabling = runCli(['mcp', 'enable', 'local'], target.io, deps);
    await opened;
    await runCli(
      ['mcp', 'update', 'local', '--command', 'node', '--arg', 'changed.mjs'],
      target.io,
      deps,
    );
    finishResolve?.();

    expect(await enabling).toBe(1);
    expect(await configuredServer(target.homedir, 'local')).toMatchObject({
      enabled: false,
      args: ['changed.mjs'],
    });
  });

  it('TTY 缺省遮罩读取不会回显秘密，未接线命令按运行错误退出', async () => {
    const target = await fixture();
    const stdout: string[] = [];
    const write = vi.spyOn(process.stdout, 'write').mockImplementation(((
      chunk: string | Uint8Array,
    ) => {
      stdout.push(String(chunk));
      return true;
    }) as typeof process.stdout.write);
    try {
      expect(
        await runCli(
          ['mcp', 'add', 'masked', '--command', 'node', '--secret', 'env:TOKEN'],
          target.io,
          { env: {}, homedir: target.homedir, isTty: true },
        ),
      ).toBe(0);
    } finally {
      write.mockRestore();
    }
    expect(probes.promptClose).toHaveBeenCalledOnce();
    expect(stdout.join('')).not.toContain(probes.promptAnswer);
    expect(stdout.join('')).not.toContain('hidden');

    expect(
      await mcpCommand({ kind: 'mcp', action: 'unknown' } as never, {
        io: target.io,
        env: {},
        homedir: target.homedir,
      }),
    ).toBe(1);
  });
});
