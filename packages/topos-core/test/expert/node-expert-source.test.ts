/**
 * `ExpertSource` 的 Node 实现：读 `<ws>/experts/<name>.json`（tasks 1.1）。
 *
 * 这一层**不解析、不校验**，只回答"按这个名字有没有一段文本"。校验放在
 * `src/expert/parse.ts` 是刻意的：换成从数据库或插件清单取专家时，
 * 校验一行都不用改，而这里换掉。
 *
 * 文件系统用真的：本文件唯一要守的边界（按名取文件不能变成按路径读任意文件）
 * 恰恰是文件系统语义，mock 掉就等于把被测的那条边界抹掉。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { createNodeExpertSource } from '@/node/expert-source';

const bases: string[] = [];

function makeDir(): { readonly base: string; readonly dir: string } {
  const base = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), 'topos-expert-source-')),
  );
  bases.push(base);
  const dir = path.join(base, 'ws', 'experts');
  fs.mkdirSync(dir, { recursive: true });
  return { base, dir };
}

afterEach(() => {
  for (const base of bases.splice(0)) {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

describe('Node 专家来源', () => {
  it('按名读出 <ws>/experts/<name>.json 的原文', async () => {
    const { dir } = makeDir();
    fs.writeFileSync(path.join(dir, 'researcher.json'), '{"name":"researcher"}');

    const source = createNodeExpertSource({ dir });

    expect(await source.load('researcher')).toBe('{"name":"researcher"}');
  });

  it('没有这个名字返回 null——"没有"是正常状态，不是异常', async () => {
    const { dir } = makeDir();

    const source = createNodeExpertSource({ dir });

    expect(await source.load('nobody')).toBeNull();
  });

  it('列出已登记的专家名（去掉扩展名，按名排序）', async () => {
    const { dir } = makeDir();
    fs.writeFileSync(path.join(dir, 'writer.json'), '{}');
    fs.writeFileSync(path.join(dir, 'researcher.json'), '{}');
    fs.writeFileSync(path.join(dir, 'notes.md'), 'not a config');
    fs.mkdirSync(path.join(dir, 'nested.json'));

    const source = createNodeExpertSource({ dir });

    expect(await source.list()).toEqual(['researcher', 'writer']);
  });

  it('目录不存在时 list 为空表、load 为 null——新工作区照样跑得起来', async () => {
    const { base } = makeDir();

    const source = createNodeExpertSource({ dir: path.join(base, 'ws', 'nowhere') });

    expect(await source.list()).toEqual([]);
    expect(await source.load('researcher')).toBeNull();
  });

  it('名字不是合法路径段时拿不到东西——按名取专家不得变成按路径读任意文件', async () => {
    const { base, dir } = makeDir();
    const outside = path.join(base, 'secret.json');
    fs.writeFileSync(outside, '{"name":"secret"}');
    fs.writeFileSync(path.join(dir, 'researcher.json'), '{"name":"researcher"}');

    const source = createNodeExpertSource({ dir });

    expect(await source.load('../../secret')).toBeNull();
    expect(await source.load('..')).toBeNull();
    expect(fs.readFileSync(outside, 'utf8')).toBe('{"name":"secret"}'); // 文件确实在那儿，只是取不到
  });

  it('保存专家配置走原子写入，并能从同一来源读回原文', async () => {
    const { dir } = makeDir();
    const source = createNodeExpertSource({ dir });

    await source.save?.('researcher', '{"name":"researcher"}');

    expect(await source.load('researcher')).toBe('{"name":"researcher"}');
  });

  it('保存时拒绝非法名字，不把按名写入变成任意路径覆盖', async () => {
    const { base, dir } = makeDir();
    const source = createNodeExpertSource({ dir });

    await expect(source.save?.('../../outside', '{}')).rejects.toMatchObject({
      code: 'expert-invalid',
    });
    expect(fs.existsSync(path.join(base, 'outside.json'))).toBe(false);
  });
});
