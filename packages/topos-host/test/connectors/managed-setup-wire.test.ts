import { withHost } from '@/../test/support.js';
import { handleMcp } from '@/mcp-rpc.js';
import { handleCapability } from '@/capability-rpc.js';
import { readMcpConfig, updateMcpConfig, upsertMcpServer } from '@topos/plugin-mcp';
import type { McpConnectorProvider, McpConnectorSetupState } from '@topos/plugin-mcp/connectors';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

let root: string;
let releaseSetup: (() => void) | undefined;
let setupStarted = false;
const connector: McpConnectorProvider = {
  definition: {
    id: 'fixture',
    name: 'Fixture',
    description: '测试连接器',
    serverIds: ['managed-fixture'],
    setup: { kind: 'flow', introduction: '测试接入。', steps: [] },
  },
  commands: ['topos-managed:fixture'],
  createSetup: (_root, save) => {
    const abort = new AbortController();
    let state: McpConnectorSetupState = { id: 'fixture-attempt', phase: 'installing' };
    let done = Promise.resolve();
    return {
      start: async () => {
        setupStarted = true;
        done = new Promise<void>((resolve) => {
          releaseSetup = resolve;
        })
          .then(() =>
            save(
              {
                id: 'managed-fixture',
                name: 'Fixture',
                transport: 'stdio',
                command: 'topos-managed:fixture',
                toolApproval: 'ask',
              },
              abort.signal,
              () => undefined,
            ),
          )
          .then(() => {
            state = { id: state.id, phase: 'ready' };
          })
          .catch(() => {
            state = { id: state.id, phase: abort.signal.aborted ? 'cancelled' : 'failed' };
          });
        return { ...state };
      },
      status: () => ({ ...state }),
      cancel: async (id) => {
        if (id !== state.id) {
          return;
        }
        abort.abort();
        state = { id, phase: 'cancelled' };
        releaseSetup?.();
        await done;
      },
      stop: () => {
        abort.abort();
        state = { id: state.id, phase: 'cancelled' };
        releaseSetup?.();
      },
    };
  },
};
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'topos-managed-setup-'));
  releaseSetup = undefined;
  setupStarted = false;
});
afterEach(async () => {
  vi.resetAllMocks();
  await rm(root, { recursive: true, force: true });
});
it('已停用的实例再次停用也能阻止迟到授权启用', async () => {
  await withHost(
    async (host) => {
      await updateMcpConfig(host.process.docs, (config) =>
        upsertMcpServer(config, {
          id: 'managed-fixture',
          name: 'Fixture',
          toolApproval: 'ask',
          transport: 'stdio',
          command: 'topos-managed:fixture',
        }),
      );
      await handleMcp(host, 'mcp.connector-connect', { provider: 'fixture' });
      await vi.waitFor(() => expect(setupStarted).toBe(true));
      await handleMcp(host, 'mcp.set-enabled', { id: 'managed-fixture', enabled: false });
      releaseSetup?.();
      await vi.waitFor(async () =>
        expect(
          await handleMcp(host, 'mcp.connector-status', { provider: 'fixture' }),
        ).toMatchObject({
          phase: 'failed',
        }),
      );
      expect((await readMcpConfig(host.process.docs)).servers[0]?.enabled).toBe(false);
    },
    { mcpConnectors: [connector] },
  );
});
it('关闭能力与正在登记的授权串行，随后仍可查询取消状态', async () => {
  await withHost(
    async (host) => {
      const original = host.process.docs.read.bind(host.process.docs);
      let release!: () => void;
      let entered = false;
      vi.spyOn(host.process.docs, 'read').mockImplementation(async (key) => {
        if (key === 'config.json' && !entered) {
          entered = true;
          await new Promise<void>((resolve) => {
            release = resolve;
          });
        }
        return original(key);
      });
      const start = handleMcp(host, 'mcp.connector-connect', { provider: 'fixture' });
      await vi.waitFor(() => expect(entered).toBe(true));
      const disable = handleCapability(host, 'capability.set', { id: 'mcp', enabled: false });
      release();
      await start;
      await disable;
      expect(await handleMcp(host, 'mcp.connector-status', { provider: 'fixture' })).toMatchObject({
        phase: 'cancelled',
      });
      expect((await readMcpConfig(host.process.docs)).servers).toEqual([]);
      await expect(
        handleMcp(host, 'mcp.connector-connect', { provider: 'fixture' }),
      ).rejects.toThrow();
    },
    { mcpConnectors: [connector] },
  );
});

it('重新授权提交后清理旧配置失败也不回滚新配置', async () => {
  let round = 0;
  const cleanup = vi.fn(async () => {
    throw new Error('cleanup failed');
  });
  const replacement: McpConnectorProvider = {
    definition: {
      id: 'replacement-fixture',
      name: 'Replacement Fixture',
      description: '测试重新授权替换。',
      serverIds: ['managed-replacement-fixture'],
      setup: { kind: 'flow', introduction: '测试重新授权。', steps: [] },
    },
    commands: ['topos-managed:replacement-fixture'],
    cleanup,
    createSetup: (_root, save) => {
      const id = `replacement-${String(++round)}`;
      let state: McpConnectorSetupState = { id, phase: 'installing' };
      return {
        start: async () => {
          await save(
            {
              id: 'managed-replacement-fixture',
              name: 'Replacement Fixture',
              transport: 'stdio',
              command: 'topos-managed:replacement-fixture',
              args: [id],
              toolApproval: 'ask',
            },
            new AbortController().signal,
            () => undefined,
          );
          state = { id, phase: 'ready' };
          return state;
        },
        status: () => state,
        cancel: async () => undefined,
        stop: () => undefined,
      };
    },
  };
  await withHost(
    async (host) => {
      await handleMcp(host, 'mcp.connector-connect', { provider: 'replacement-fixture' });
      await handleMcp(host, 'mcp.connector-connect', { provider: 'replacement-fixture' });
      const saved = (await readMcpConfig(host.process.docs)).servers[0];

      expect(saved?.transport).toBe('stdio');
      if (saved?.transport !== 'stdio') {
        throw new Error('测试连接器应保存为标准输入输出传输。');
      }
      expect(saved?.args).toEqual(['replacement-2']);
      expect(saved?.enabled).toBe(true);
      expect(cleanup).toHaveBeenCalledOnce();
    },
    { mcpConnectors: [replacement] },
  );
});
