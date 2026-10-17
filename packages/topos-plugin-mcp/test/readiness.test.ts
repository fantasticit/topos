/**
 * MCP 的就绪自报（`topos-plugin-readiness-status` 第二个消费者）：只读用户级配置，
 * 判据是「添加过服务器，但全部停用了」；一个都没添加是缺省常态，不提示。真配置存储，判答复的形状，不判措辞。
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { createProcessContext, type ProcessContext } from '@topos/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { setMcpServerEnabled, updateMcpConfig, upsertMcpServer } from '@/manage.js';
import { MCP_READINESS_METHOD, mcpReadinessControl } from '@/readiness.js';

let home: string;
let runtime: ProcessContext;

beforeEach(async () => {
  home = await mkdtemp(path.join(tmpdir(), 'topos-mcp-readiness-'));
  runtime = createProcessContext({ home });
});

afterEach(async () => {
  runtime.dispose();
  await rm(home, { recursive: true, force: true });
});

async function addServer(id: string, enabled: boolean): Promise<void> {
  await updateMcpConfig(
    runtime.docs,
    (current) =>
      setMcpServerEnabled(
        upsertMcpServer(current, {
          id,
          name: id,
          transport: 'stdio',
          command: 'node',
          toolApproval: 'ask',
        }),
        id,
        enabled,
      ),
    'local',
  );
}

async function readiness(): Promise<unknown> {
  return mcpReadinessControl.handle({ home, runtime }, MCP_READINESS_METHOD, {});
}

describe('MCP 就绪自报', () => {
  it('一个服务器都没添加（缺省常态）→ 就绪，不提示', async () => {
    expect(await readiness()).toEqual({ ready: true });
  });

  it('添加过服务器但全部停用 → 差一件事，带给用户的那句话', async () => {
    await addServer('off', false);
    await addServer('off-too', false);

    expect(await readiness()).toEqual({ ready: false, needsConfig: expect.any(String) });
  });

  it('至少一个已启用的服务器 → 就绪（不起连接：command 根本不是 MCP 服务器也答就绪）', async () => {
    await addServer('off', false);
    await addServer('on', true);

    expect(await readiness()).toEqual({ ready: true });
  });

  it('拿不到配置存储 → 抛出（平台按「不知道」处理）', async () => {
    await expect(
      mcpReadinessControl.handle({ home }, MCP_READINESS_METHOD, {}),
    ).rejects.toMatchObject({ code: 'PLUGIN_RUNTIME_UNAVAILABLE' });
  });

  it('清单把这个方法登记为就绪自报，且它在已声明的 control 里', async () => {
    const manifest = JSON.parse(
      await readFile(path.join(process.cwd(), 'package.json'), 'utf8'),
    ) as {
      readonly toposPlugin: {
        readonly declares: {
          readonly controls: readonly string[];
          readonly readiness?: { readonly status: string };
        };
      };
    };

    expect(manifest.toposPlugin.declares.readiness).toEqual({ status: MCP_READINESS_METHOD });
    expect(manifest.toposPlugin.declares.controls).toContain(MCP_READINESS_METHOD);
  });
});
