import { access, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import { createSdkMcpClient } from '@/sdk-client.js';
import type { McpStdioServerConfig } from '@/types.js';

const roots: string[] = [];
const fixture = fileURLToPath(new URL('./fixtures/stdio-server.mjs', import.meta.url));

afterEach(async () => {
  await Promise.all(
    roots
      .splice(0)
      .map((root) => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 20 })),
  );
});

async function target() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'topos-mcp-sdk-'));
  roots.push(root);
  return { root, marker: path.join(root, 'closed.txt') };
}

function config(env: McpStdioServerConfig['env'] = {}): McpStdioServerConfig {
  return {
    id: 'official',
    name: '官方测试服务器',
    enabled: true,
    toolApproval: 'ask',
    transport: 'stdio',
    command: process.execPath,
    args: [fixture],
    env,
    /*
     * **这两个数字是"别永远挂着"的兜底，不是被断言的性质。**
     *
     * 它们从前是 5 秒 / 2 秒。全仓并行跑测试时（`pnpm -r --parallel run test` 会同时
     * 起二十个 vitest，外加 `topos-desktop` 那条 `prepare-bundle.mjs` 的整仓构建），
     * 起一个 node 子进程再走完一个 JSON-RPC 往返就要好几秒——实测这两条用例在整仓
     * 并行下以 `SdkError: Request timed out` 变红，单独跑 1.5 秒全绿。**那是机器负载
     * 的读数，不是被测行为的读数**。
     *
     * 放宽不丢任何区分力：没有一条用例断"正常调用必须在 2 秒内回来"；超时机制本身由
     * 下面「调用超时由 SDK 中止」那条用显式的 20 毫秒守着，而那条用的 `slow` 只睡
     * 200 毫秒（`fixtures/stdio-server.mjs`），与这里的数字无关。
     *
     * **为什么是 10 秒而不是更大**：实测在整仓并行下整条用例约 6.5 秒，10 秒有足够余量；
     * 再往上只会让"真挂死"那一档更难看——`vitest.config.ts` 的 `testTimeout` 是 30 秒，
     * 而第一条用例串着 connect + listTools + callTool 三次往返，每次都顶满就会先撞上
     * 那 30 秒，红出来的是一句通用的 test timed out，不如 `SdkError` 具体。
     */
    connectTimeoutMs: 10_000,
    callTimeoutMs: 10_000,
  };
}

describe('官方 SDK stdio 客户端', () => {
  it('优先协商 2026 协议、发现并调用工具，关闭时回收子进程', async () => {
    const place = await target();
    const client = await createSdkMcpClient(
      config({ CLOSE_MARKER: { source: 'literal', value: place.marker } }),
      { workspaceRoot: place.root },
    );
    const tools = await client.listTools();
    const result = await client.callTool('echo', { text: 'hello' }, undefined);

    expect(client.protocolVersion).toBe('2026-07-28');
    expect(tools.map((tool) => tool.name)).toEqual(['echo', 'environment', 'slow', 'form', 'url']);
    expect(textOf(result)).toContain('hello');
    await client.close();
    await until(async () => fileExists(place.marker));
  });

  it('自动兼容 2025 协议，且只下发安全基础环境与显式变量', async () => {
    const place = await target();
    const client = await createSdkMcpClient(
      config({
        MCP_LEGACY: { source: 'literal', value: '1' },
        EXPLICIT_TEST: { source: 'env', name: 'EXPLICIT_TEST' },
      }),
      {
        workspaceRoot: place.root,
        environment: { EXPLICIT_TEST: 'visible', LEAK_TEST: 'must-not-leak' },
      },
    );
    try {
      const result = await client.callTool('environment', {}, undefined);
      expect(client.protocolVersion).toBe('2025-06-18');
      expect(textOf(result)).toContain('"explicit":"visible"');
      expect(textOf(result)).toContain('"leaked":null');
      expect(textOf(result)).not.toContain('must-not-leak');
    } finally {
      await client.close();
    }
  });

  it('form、URL 与多选 elicitation 经自动多轮重试完成', async () => {
    const place = await target();
    const seen: string[] = [];
    const client = await createSdkMcpClient(config(), {
      workspaceRoot: place.root,
      input: async (request) => {
        seen.push(request.url === undefined ? request.prompt : request.url);
        if (request.url !== undefined) {
          return { outcome: 'answered' };
        }
        return request.multiple === true
          ? { outcome: 'answered', choiceIds: ['a', 'b'] }
          : { outcome: 'answered', value: 'Alice' };
      },
    });
    try {
      const form = await client.callTool('form', {}, undefined);
      const url = await client.callTool('url', {}, undefined);
      expect(textOf(form)).toContain('Alice');
      expect(textOf(form)).toContain('["a","b"]');
      expect(textOf(url)).toContain('accept');
      expect(seen).toHaveLength(3);
    } finally {
      await client.close();
    }
  });

  it('调用超时由 SDK 中止，不会拖住整轮', async () => {
    const place = await target();
    const client = await createSdkMcpClient(
      { ...config(), callTimeoutMs: 20 },
      { workspaceRoot: place.root },
    );
    try {
      await expect(client.callTool('slow', {}, undefined)).rejects.toThrow();
    } finally {
      await client.close();
    }
  });

  it('运行中止信号会取消在途调用', async () => {
    const place = await target();
    const client = await createSdkMcpClient(config(), { workspaceRoot: place.root });
    const controller = new AbortController();
    try {
      const pending = client.callTool('slow', {}, controller.signal);
      controller.abort(new Error('测试中止'));
      await expect(pending).rejects.toThrow();
    } finally {
      await client.close();
    }
  });
});

function textOf(
  result: Awaited<ReturnType<Awaited<ReturnType<typeof createSdkMcpClient>>['callTool']>>,
) {
  return result.content
    .filter(
      (block): block is Extract<(typeof result.content)[number], { type: 'text' }> =>
        block.type === 'text',
    )
    .map((block) => block.text)
    .join('\n');
}

async function fileExists(targetPath: string): Promise<boolean> {
  return access(targetPath).then(
    () => true,
    () => false,
  );
}

async function until(check: () => Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (!(await check())) {
    if (Date.now() >= deadline) {
      throw new Error('等待 stdio 服务器关闭超时。');
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
  }
}
