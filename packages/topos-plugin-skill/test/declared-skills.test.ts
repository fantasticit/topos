/**
 * 专家包自带技能：**只认声明**（`topos-expert-market` 第 5 步）。
 *
 * 这一条不是形式主义。实物里就有它会当场撞上的形态：
 * `third/team/product-strategy-team` 磁盘上有 `skills/product-playbook/`，而它的
 * 清单里**根本没有 `skills` 字段**。扫目录的实现会把一份作者从未声明过的技能塞进
 * 模型的清单，而用户在点头那一刻从未被告知——与「三处点名之外的 agent 不装」同构。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { createDeclaredSkillSource } from '@/source';

const bases: string[] = [];

function makePackage(skills: Readonly<Record<string, string>>): string {
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'topos-declared-')));
  bases.push(base);
  for (const [name, body] of Object.entries(skills)) {
    fs.mkdirSync(path.join(base, 'skills', name), { recursive: true });
    fs.writeFileSync(path.join(base, 'skills', name, 'SKILL.md'), body);
  }
  return base;
}

afterEach(() => {
  for (const base of bases.splice(0)) {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

describe('只认声明的技能来源', () => {
  it('磁盘上有但清单没声明的技能一条都不进来', async () => {
    const root = makePackage({ xlsx: 'xlsx 的正文', 'product-playbook': '没被声明的那一份' });

    const source = createDeclaredSkillSource({ root, dirs: ['skills/xlsx'] });

    expect(await source.list()).toEqual(['xlsx']);
    expect(await source.load('product-playbook')).toBeNull();
  });

  it('声明过的取得回正文与目录，顺序跟着声明走', async () => {
    const root = makePackage({ xlsx: 'xlsx 的正文', docx: 'docx 的正文' });

    const source = createDeclaredSkillSource({ root, dirs: ['skills/docx', 'skills/xlsx'] });

    expect(await source.list()).toEqual(['docx', 'xlsx']);
    expect(await source.load('xlsx')).toBe('xlsx 的正文');
    expect(await source.dirOf?.('xlsx')).toBe(path.join(root, 'skills', 'xlsx'));
  });

  it('声明了但目录里没有正文时不列出它，也取不到', async () => {
    // 判据与 `createNodeSkillSource` 一字不差：有目录没正文的东西，模型会据它
    // 拼出跑不通的命令。
    const root = makePackage({ xlsx: 'xlsx 的正文' });
    fs.mkdirSync(path.join(root, 'skills', 'empty'), { recursive: true });

    const source = createDeclaredSkillSource({ root, dirs: ['skills/xlsx', 'skills/empty'] });

    expect(await source.list()).toEqual(['xlsx']);
    expect(await source.dirOf?.('empty')).toBeNull();
  });
});
