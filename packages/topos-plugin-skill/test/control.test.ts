import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { ControlError } from '@topos/core/plugin-control';
import { afterEach, describe, expect, it } from 'vitest';

import { handleSkillControl } from '@/control.js';

import { makeTarGz } from './support/archive.js';

const scratch: string[] = [];

afterEach(async () => {
  await Promise.all(scratch.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

async function homeOf(): Promise<string> {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-skill-control-'));
  scratch.push(home);
  return home;
}

const ARCHIVE = makeTarGz([{ name: 'SKILL.md', contents: '# 画图\n照这个画。\n' }]);

describe('技能插件控制面', () => {
  it('压缩包安装到用户级技能目录并剥掉文件名中的路径段', async () => {
    const home = await homeOf();
    const result = await handleSkillControl({ home }, 'skill.install-archive', {
      name: '../../charts.tar.gz',
      bytes: ARCHIVE.toString('base64'),
    });

    expect(result).toEqual({ installed: ['charts'] });
    expect(await readFile(path.join(home, 'skills', 'charts', 'SKILL.md'), 'utf8')).toContain(
      '照这个画',
    );
  });

  it('不支持的后缀由插件控制面按参数非法拒绝，且不创建技能目录', async () => {
    const home = await homeOf();
    const error = await handleSkillControl({ home }, 'skill.install-archive', {
      name: 'charts.rar',
      bytes: ARCHIVE.toString('base64'),
    }).then(
      () => undefined,
      (reason: unknown) => reason,
    );

    expect(error).toBeInstanceOf(ControlError);
    expect((error as ControlError).code).toBe('INVALID_PARAMS');
    expect((error as ControlError).rpcCode).toBe(-32602);
    expect((error as Error).message).toMatch(/\.tar\.gz/u);
    expect(await readdir(path.join(home, 'skills')).catch(() => [])).toEqual([]);
  });

  it('本机路径安装与显式覆盖都由插件兑现', async () => {
    const home = await homeOf();
    const source = path.join(await homeOf(), 'charts.tar.gz');
    await writeFile(source, ARCHIVE);

    await expect(
      handleSkillControl({ home }, 'skill.install-dir', { source, force: false }),
    ).resolves.toEqual({ installed: ['charts'] });
    await expect(
      handleSkillControl({ home }, 'skill.install-dir', { source, force: true }),
    ).resolves.toEqual({ installed: ['charts'] });
  });
});
