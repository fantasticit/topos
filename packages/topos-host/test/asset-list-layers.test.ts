/** 宿主仍然拥有的专家与工作流资产 RPC。技能资产已经迁入 Skill 插件控制面。 */
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { ToposHost } from '@/host.js';
import { dispatchControl } from '@/control.js';

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

async function openHost() {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-asset-layers-'));
  dirs.push(home);
  const host = new ToposHost({ home, homedir: home, env: {} });
  await host.createWorkspace('w1', 'w1');
  host.selectWorkspace('w1');
  return { home, host };
}

/** 走真正的 RPC 通道——那是界面唯一的入口。 */
async function rpc(host: ToposHost, method: string, params: unknown = {}): Promise<unknown> {
  const reply = (await dispatchControl(host, {
    jsonrpc: '2.0',
    id: 1,
    method,
    params,
  })) as { result?: unknown; error?: { message?: string } };
  if (reply.error !== undefined) {
    throw new Error(reply.error.message ?? '调用失败');
  }
  return reply.result;
}

interface ListedAsset {
  readonly name: string;
  readonly description?: string;
}

/** 清单里的名字。资产清单是 `{name, description?}`，取名字要过这一道。 */
function namesOf(listed: unknown): string[] {
  return (listed as readonly ListedAsset[]).map((item) => item.name);
}

function entryOf(listed: unknown, name: string): ListedAsset | undefined {
  return (listed as readonly ListedAsset[]).find((item) => item.name === name);
}

describe('expert.list', () => {
  it('列得出包自带的专家', async () => {
    const { host } = await openHost();
    try {
      const listed = await rpc(host, 'expert.list');

      expect(namesOf(listed)).toContain('researcher');
    } finally {
      host.dispose();
    }
  });

  it('读得出内置专家的配置', async () => {
    const { host } = await openHost();
    try {
      const read = (await rpc(host, 'expert.read', { name: 'researcher' })) as { body?: string };

      expect(read.body ?? '').toContain('researcher');
    } finally {
      host.dispose();
    }
  });
});

/**
 * **清单要带描述**：模型那一侧早就看得见（`skillCatalogOf` 把「名字 —— 适用时机」
 * 填进系统提示词），界面上却只有一排 `research`、`reviewing` 这样的标识符。
 * 用户看不出每个是干什么的，只能靠猜或者去翻文件。
 */
describe('清单带描述', () => {
  it('专家清单从 JSON 的 description 抠出描述', async () => {
    const { host } = await openHost();
    try {
      await rpc(host, 'expert.write', {
        name: '审稿人',
        body: JSON.stringify({ name: '审稿人', description: '只挑毛病，不改代码' }),
      });

      const listed = await rpc(host, 'expert.list');

      expect(entryOf(listed, '审稿人')).toEqual({
        name: '审稿人',
        description: '只挑毛病，不改代码',
      });
    } finally {
      host.dispose();
    }
  });

  /*
   * **工作流仍然是名字数组。** 它走 `listNamedDirs` 而不是 `workflows.list()`——
   * 那个来源会整份校验并过滤掉坏模板，对模型是对的，对界面正好相反：
   * 用户得看得见那份坏的才改得动它。
   */
  it('工作流清单不跟着改，仍是名字数组', async () => {
    const { host } = await openHost();
    try {
      await rpc(host, 'workflow.write', { name: '走查', body: '# 走查\n' });

      const listed = await rpc(host, 'workflow.list');

      expect(listed).toEqual(['走查']);
    } finally {
      host.dispose();
    }
  });
});
