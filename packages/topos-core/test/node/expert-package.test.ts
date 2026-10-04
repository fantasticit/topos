/**
 * 从磁盘上一个包目录读出专家包（`topos-expert-market` 顺序表第 4 步的落地形态）。
 *
 * 文件系统用真的：本文件要守的两条恰恰是文件系统语义——「目录里躺着的那份草稿
 * 不算数」与「`agents` 三种实物形态都找得到文件」，mock 掉就等于把被测的边界抹掉。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { readExpertPackage } from '@/node/expert-package';
import { expertPackageSource } from '@/expert/roster';
import { ExpertError } from '@/expert/types';

const bases: string[] = [];

function agentFile(name: string, body: string): string {
  return ['---', `name: ${name}`, `description: ${name} 的一句话`, '---', '', body, ''].join('\n');
}

/** 造一个包目录：清单 + 一批 `agents/*.md`。 */
function makePackage(manifest: unknown, agents: Readonly<Record<string, string>>): string {
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'topos-expert-pkg-')));
  bases.push(base);
  fs.writeFileSync(path.join(base, 'expert.json'), JSON.stringify(manifest, null, 2));
  fs.mkdirSync(path.join(base, 'agents'), { recursive: true });
  for (const [name, body] of Object.entries(agents)) {
    fs.writeFileSync(path.join(base, 'agents', `${name}.md`), agentFile(name, body));
  }
  return base;
}

afterEach(() => {
  for (const base of bases.splice(0)) {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

const TEAM_AGENTS = {
  'product-director': '你是产品总监。',
  'requirement-analyst': '你写 PRD。',
  // **磁盘上有、清单里没点名**：作者随手放进去的一份草稿。
  'draft-helper': '你是一份还没写完的草稿。',
};

describe('从磁盘读一个专家包', () => {
  it('agents 是目录字符串时（product-strategy-team 的实物形态）照样找得到定义', async () => {
    const root = makePackage(
      {
        name: 'product-strategy-team',
        expertType: 'team',
        agents: './agents/',
        teamInfo: { leadAgent: 'product-director', memberAgents: ['requirement-analyst'] },
      },
      TEAM_AGENTS,
    );

    const pkg = await readExpertPackage(root);

    expect(pkg?.roster.lead.name).toBe('product-director');
    expect(pkg?.roster.persona.body).toContain('你是产品总监');
    expect(pkg?.roster.members.map((one) => one.name)).toEqual(['requirement-analyst']);
  });

  it('agents 字段缺席时（software-company 的实物形态）落到缺省目录也找得到', async () => {
    const root = makePackage(
      {
        name: 'software-company',
        expertType: 'team',
        agentName: 'product-director',
        teamInfo: { leadAgent: 'product-director', memberAgents: ['requirement-analyst'] },
      },
      TEAM_AGENTS,
    );

    const pkg = await readExpertPackage(root);

    expect(pkg?.roster.members.map((one) => one.name)).toEqual(['requirement-analyst']);
  });

  it('清单没点名的草稿不出现在任何执行者名单里', async () => {
    const root = makePackage(
      {
        name: 'product-strategy-team',
        expertType: 'team',
        agents: './agents/',
        teamInfo: { leadAgent: 'product-director', memberAgents: ['requirement-analyst'] },
      },
      TEAM_AGENTS,
    );

    const pkg = await readExpertPackage(root);
    const experts = expertPackageSource(pkg?.roster as never, { tools: ['Read'] });

    expect(await experts.list()).toEqual(['requirement-analyst']);
    expect(pkg?.roster.lead.name).not.toBe('draft-helper');
    expect(await experts.load('draft-helper')).toBeNull();
  });

  it('目录里那份草稿写坏了也不影响这个包装起来', async () => {
    // 「先把 agents/ 全读进来再过滤」的实现会在这里整个包起不来，而那份草稿
    // 作者从来没声明过。
    const root = makePackage(
      {
        name: 'product-strategy-team',
        expertType: 'team',
        teamInfo: { leadAgent: 'product-director', memberAgents: ['requirement-analyst'] },
      },
      TEAM_AGENTS,
    );
    fs.writeFileSync(path.join(root, 'agents', 'draft-helper.md'), '没有 frontmatter 的半截草稿');

    const pkg = await readExpertPackage(root);

    expect(pkg?.roster.members.map((one) => one.name)).toEqual(['requirement-analyst']);
  });

  it('没有 expert.json 的包返回 null——"它不是专家包"是正常状态，不是错误', async () => {
    const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'topos-plain-pkg-')));
    bases.push(base);

    expect(await readExpertPackage(base)).toBeNull();
  });

  it('自称是专家包但清单坏了时抛，不静默退化成"什么都没声明"', async () => {
    const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'topos-bad-pkg-')));
    bases.push(base);
    fs.writeFileSync(path.join(base, 'expert.json'), '{ 这不是 JSON');

    await expect(readExpertPackage(base)).rejects.toThrowError(ExpertError);
  });

  it('先执行宿主提供的清单迁移，再进入 core 闭集解析', async () => {
    const root = makePackage(
      {
        name: 'legacy-package',
        expertType: 'team',
        legacyOwnerField: true,
        teamInfo: { leadAgent: 'product-director', memberAgents: ['requirement-analyst'] },
      },
      TEAM_AGENTS,
    );
    const sources: string[] = [];

    const pkg = await readExpertPackage(root, (source, text) => {
      sources.push(source);
      const manifest = JSON.parse(text) as Record<string, unknown>;
      delete manifest.legacyOwnerField;
      return JSON.stringify(manifest);
    });

    expect(sources).toEqual([path.join(root, 'expert.json')]);
    expect(pkg?.manifest.id).toBe('legacy-package');
  });

  it('点了名却没有定义文件时抛，不静默少一个人', async () => {
    const root = makePackage(
      {
        name: 'product-strategy-team',
        expertType: 'team',
        teamInfo: {
          leadAgent: 'product-director',
          memberAgents: ['requirement-analyst', 'user-researcher'],
        },
      },
      TEAM_AGENTS,
    );

    await expect(readExpertPackage(root)).rejects.toThrowError(ExpertError);
  });
});
