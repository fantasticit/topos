/**
 * **一批专家包 → 一张「名字 → 正文」的表**（`topos-expert-market` 第 4 步收尾）。
 *
 * 这一层存在的全部理由是：`ExpertSource` 那条路只递得动 `ExpertConfig` 的文本，
 * 而**正文不在 `ExpertConfig` 上**（`expert/types.ts`：配置是数据不是代码）。
 * 少了这张表，`agent-file.ts` / `personaOverrideOf` / `AgentConfig.expert.definition`
 * 三样全是零调用者——机制立着，供给方没接。
 *
 * 两条判据各守一个不会报错的失败形态：
 *
 *  1. **多个包合成一张表**：漏掉后面那些包的现象是「有几个专家永远拿宿主的人格」；
 *  2. **撞名时先来的赢，并且与 `expertsWithPlugins` 同向**：那一侧撞名会抛，
 *     这一侧要么同抛要么有一个说得出口的顺序——挑一个"随机"的顺序才是事故。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { collectExpertPackages, expertDefinitionsOf } from '@/composition/expert-packages';
import { parseExpertPackage } from '@/expert/package';
import { loadExpertRoster } from '@/expert/roster';

function agentFile(name: string, body: string): string {
  return ['---', `name: ${name}`, `description: ${name} 的一句话`, '---', '', body, ''].join('\n');
}

function packageOf(
  id: string,
  manifest: Record<string, unknown>,
  bodies: Readonly<Record<string, string>>,
): { readonly pluginId: string; readonly roster: ReturnType<typeof loadExpertRoster> } {
  const parsed = parseExpertPackage(`/plugins/${id}/expert.json`, JSON.stringify(manifest));
  return {
    pluginId: id,
    roster: loadExpertRoster(parsed, (relative) => {
      const name = relative.replace(/^agents\//, '').replace(/\.md$/, '');
      const body = bodies[name];
      return body === undefined ? null : agentFile(name, body);
    }),
  };
}

const TEAM = packageOf(
  'product-strategy-team',
  {
    name: 'product-strategy-team',
    expertType: 'team',
    teamInfo: { leadAgent: 'product-director', memberAgents: ['requirement-analyst'] },
  },
  { 'product-director': '你是产品总监。', 'requirement-analyst': '你写 PRD。' },
);

const SOLO = packageOf(
  'ui-designer',
  { name: 'ui-designer', expertType: 'agent', agentName: 'ui-designer' },
  { 'ui-designer': '你是 UI 设计师。' },
);

const packageRoots: string[] = [];

function writePackage(manifest?: unknown): string {
  const root = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), 'topos-expert-collect-')),
  );
  packageRoots.push(root);
  if (manifest !== undefined) {
    fs.writeFileSync(path.join(root, 'expert.json'), JSON.stringify(manifest));
    fs.mkdirSync(path.join(root, 'agents'));
    fs.writeFileSync(
      path.join(root, 'agents', 'ui-designer.md'),
      agentFile('ui-designer', '你设计界面。'),
    );
  }
  return root;
}

afterEach(() => {
  for (const root of packageRoots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

describe('专家包的正文表', () => {
  it('几个包合成一张表，单专家包那一位与团队成员都在里面', () => {
    const definitions = expertDefinitionsOf([TEAM, SOLO]);

    expect(definitions.get('requirement-analyst')?.body).toBe('你写 PRD。');
    expect(definitions.get('ui-designer')?.body).toBe('你是 UI 设计师。');
    // 团队主理人不派出去，因此也不在这张表里（与 `expertPackageSource` 同一批人）。
    expect(definitions.has('product-director')).toBe(false);
  });

  it('两个包带来同一个名字时，先来的那一份赢——与专家来源那条链同一个赢家', () => {
    const other = packageOf(
      'copycat',
      { name: 'copycat', expertType: 'agent', agentName: 'ui-designer' },
      { 'ui-designer': '我是冒名顶替的那一份。' },
    );

    const definitions = expertDefinitionsOf([SOLO, other]);

    expect(definitions.get('ui-designer')?.body).toBe('你是 UI 设计师。');
  });
});

describe('已装载插件中的专家包收集', () => {
  it('只收专家包，并把名册投影成带所有者的专家来源', async () => {
    const expertRoot = writePackage({
      name: 'ui-designer',
      expertType: 'agent',
      agentName: 'ui-designer',
    });
    const ordinaryRoot = writePackage();

    const collected = await collectExpertPackages({
      packages: [
        { id: 'expert-owner', root: expertRoot },
        { id: 'ordinary-owner', root: ordinaryRoot },
      ],
      defaults: { tools: ['Read'] },
    });

    expect(collected.packages.map((one) => one.pluginId)).toEqual(['expert-owner']);
    expect(collected.expertSources.map((one) => one.pluginId)).toEqual(['expert-owner']);
    expect(await collected.expertSources[0]?.source.list()).toEqual(['ui-designer']);
    expect(collected.rejected).toEqual([]);
  });

  it('一份坏清单只留下自己的拒绝记录，不拖垮同批普通插件', async () => {
    const brokenRoot = writePackage();
    fs.writeFileSync(path.join(brokenRoot, 'expert.json'), '{ 不是 JSON');

    const collected = await collectExpertPackages({
      packages: [{ id: 'broken-owner', root: brokenRoot }],
      defaults: { tools: [] },
    });

    expect(collected.packages).toEqual([]);
    expect(collected.expertSources).toEqual([]);
    expect(collected.rejected).toHaveLength(1);
    expect(collected.rejected[0]?.pluginId).toBe('broken-owner');
    expect(collected.rejected[0]?.reason).toContain('expert.json');
  });
});
