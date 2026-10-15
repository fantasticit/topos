import path from 'node:path';

import { externalInputContribution } from '@topos/plugin-node-api';

import { workspaceSkillSource } from './runtime.js';
import { readDisabledSkills } from './state.js';
import { SKILL_FILE_NAME } from './source.js';

const MAX_SKILLS = 8;

/** 把插件自有 mention 文法转换为外部运行时可读的正文文件路径。 */
export const skillExternalInput = externalInputContribution({
  order: 100,
  async transform(owner, text) {
    const matches = [...text.matchAll(/@skill\{([^{}|]+)(?:\|([^{}]*))?\}/gu)];
    if (matches.length === 0) {
      return text;
    }
    if (matches.length > MAX_SKILLS) {
      throw new Error(`一次最多引用 ${String(MAX_SKILLS)} 份技能，请分批发送。`);
    }
    const source = workspaceSkillSource(owner.workspace);
    const disabled = await readDisabledSkills(owner.workspace.process.docs, owner.workspace.userId);
    const replacements: { start: number; end: number; replacement: string }[] = [];
    for (const matched of matches) {
      const id = matched[1]!;
      const dir = await source.dirOf?.(id);
      if (dir === undefined || dir === null) {
        throw new Error(
          `没有找到名为 ${id} 的技能。它可能尚未安装，或名称已经变更；请在「插件」页的「技能」里确认后重新发送。`,
        );
      }
      if (disabled.has(id)) {
        throw new Error(`技能“${id}”已停用，无法引用。请在「插件」页的「技能」页签中启用后重试。`);
      }
      replacements.push({
        start: matched.index,
        end: matched.index + matched[0].length,
        replacement: `技能 ${JSON.stringify({
          name: id,
          path: path.join(dir, SKILL_FILE_NAME).replaceAll('\\', '/'),
        })}（动手前先读这份文件）`,
      });
    }
    let result = text;
    for (const entry of replacements.reverse()) {
      result = result.slice(0, entry.start) + entry.replacement + result.slice(entry.end);
    }
    return result;
  },
});
