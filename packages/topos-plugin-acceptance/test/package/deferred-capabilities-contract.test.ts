/**
 * 随仓插件的延迟加载声明（`openspec/changes/topos-deferred-capabilities`）。
 *
 * 契约解析已经保证组内工具 ⊆ `declares.tools`；这里补解析阶段看不到的那一半：
 * **组引用的节 id 真的在插件自己的提示词目录里**。装配处对此 fail-closed（D7），
 * 拼错一个 id 会让每一次运行起不来——在这里先红，比在用户机器上红早得多。
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { parsePromptSection } from '@topos/core';

import { pluginPackages } from './support/workspace.js';

function sectionIdsOf(root: string): ReadonlySet<string> {
  const dir = path.join(root, 'prompts');
  if (!existsSync(dir)) {
    return new Set();
  }
  return new Set(
    readdirSync(dir)
      .filter((name) => name.endsWith('.md'))
      .map((name) => parsePromptSection(name, readFileSync(path.join(dir, name), 'utf8')).id),
  );
}

/** 本 change 要求完成声明的插件与各自的组（插件知识，只许住在验收包）。 */
const EXPECTED: Readonly<Record<string, readonly string[]>> = {
  '@topos/plugin-wiki': ['wiki'],
  '@topos/plugin-automation': ['automation'],
  '@topos/plugin-app-theme': ['app-theme'],
  '@topos/plugin-team': ['team-admin'],
  '@topos/plugin-external-agent': ['external-agent'],
};

describe('随仓插件的延迟加载声明', () => {
  it('五个目标插件都声明了各自的组', () => {
    const declared = Object.fromEntries(
      pluginPackages()
        .filter((one) => one.name in EXPECTED)
        .map((one) => [one.name, (one.manifest.declares.deferred ?? []).map((group) => group.id)]),
    );
    expect(declared).toEqual(EXPECTED);
  });

  it('组引用的每个节 id 都在插件自己的提示词目录里', () => {
    const missing = pluginPackages().flatMap((one) => {
      const ids = sectionIdsOf(one.root);
      return (one.manifest.declares.deferred ?? []).flatMap((group) =>
        group.prompts.filter((id) => !ids.has(id)).map((id) => `${one.dir}:${group.id}:${id}`),
      );
    });
    expect(missing).toEqual([]);
  });

  it('团队插件只延迟管理面：黑板工具不在任何组里', () => {
    const team = pluginPackages().find((one) => one.name === '@topos/plugin-team');
    const deferred = new Set((team?.manifest.declares.deferred ?? []).flatMap((g) => g.tools));
    expect(deferred.has('blackboard_write')).toBe(false);
    expect(deferred.has('blackboard_read')).toBe(false);
    expect([...deferred].sort()).toEqual(['expert_create', 'team_create', 'team_start']);
  });
});
