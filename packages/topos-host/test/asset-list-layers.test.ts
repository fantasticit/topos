/** 宿主仍然拥有的专家与工作流资产 RPC；其它资产由各自插件控制面拥有。 */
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
