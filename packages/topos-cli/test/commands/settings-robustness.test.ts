/**
 * **一份缺字段的模型档案，不许让整个命令行变砖。**
 *
 * `readSystemConfig` 只保证数组元素是"带 id 的对象"——逐字段的必填性只活在类型里。
 * 手改过、旧版本写的、第三方工具写的档案少一个 `fillUsage` 时，
 * `shared.profile.fillUsage.length` 会让**每一条命令**（含 `topos doctor`）以
 * `Cannot read properties of undefined (reading 'length')` 退 1——
 * 用户连进去改配置的路都没有。
 *
 * core 自己在 `model-profiles.ts` 里写着这条规矩：「抛的代价是整个客户端起不来，
 * 用户连改配置的界面都进不去」。这里是同一句话在命令行侧的落点。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { openProcess } from '@/commands/runtime.js';
import { resolveSettings } from '@/commands/settings.js';

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

async function tempHome(): Promise<string> {
  const made = await mkdtemp(path.join(os.tmpdir(), 'topos-settings-'));
  dirs.push(made);
  return made;
}

/** 一份**少了 `fillUsage`** 的共用档案，且被选为当前档案。 */
const HALF_PROFILE = JSON.stringify({
  version: 1,
  models: {
    currentId: 'p1',
    profiles: [
      {
        id: 'p1',
        displayName: '手改过的',
        baseUrl: 'http://127.0.0.1:11434/v1',
        model: 'm',
      },
    ],
    secrets: { p1: 'sk-本地' },
  },
  workspaces: [],
});

describe('共用档案缺字段', () => {
  it('照常解析得出设置，不抛', async () => {
    const home = await tempHome();
    const runtime = openProcess({ home, homedir: home, env: {} });
    try {
      await runtime.docs.write('config.json', HALF_PROFILE);

      const settings = await resolveSettings(runtime, {});

      // 缺的那一项按"没有"处理，不是让整条链断掉。
      expect(settings.fillUsage).toEqual([]);
    } finally {
      runtime.dispose();
    }
  });

  it('档案里别的字段照常读得出来——上一条不是靠整份丢掉换来的', async () => {
    const home = await tempHome();
    const runtime = openProcess({ home, homedir: home, env: {} });
    try {
      await runtime.docs.write('config.json', HALF_PROFILE);

      const settings = await resolveSettings(runtime, {});

      expect(settings.endpoint?.model).toBe('m');
    } finally {
      runtime.dispose();
    }
  });
});
