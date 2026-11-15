/**
 * Agent 运行时的就绪自报（`topos-plugin-readiness-status` tasks 2.3）：只读用户级配置里落盘的检查结论，
 * 判据是「每一个已启用的档案，上一次检查都没找到程序」。没检查过的档案算「不知道」，不算缺。
 * 真配置存储，判答复的形状，不判措辞。
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EXTERNAL_READINESS_METHOD, externalReadinessControl } from '@/readiness.js';

let home: string;

beforeEach(async () => {
  home = await mkdtemp(path.join(tmpdir(), 'topos-external-readiness-'));
});

afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

describe('Agent 运行时就绪自报', () => {
  it('拿不到配置存储 → 抛出（平台按「不知道」处理）', async () => {
    await expect(
      externalReadinessControl.handle({ home }, EXTERNAL_READINESS_METHOD, {}),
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

    expect(manifest.toposPlugin.declares.readiness).toEqual({ status: EXTERNAL_READINESS_METHOD });
    expect(manifest.toposPlugin.declares.controls).toContain(EXTERNAL_READINESS_METHOD);
  });
});
