import path from 'node:path';
import { readdir } from 'node:fs/promises';
import { type WorkspaceContext } from '@topos/core';
import { createPresetSkills, workspaceSkillSource } from '@topos/plugin-skill';

/** 历史保存只复制正文；仅对未修改、无其它文件的预制副本恢复展示来源。 */
export async function skillDisplaySource(workspace: WorkspaceContext, name: string) {
  const source = workspaceSkillSource(workspace);
  const presets = createPresetSkills();
  const presetRoot = await presets.dirOf?.(name);
  const activeRoot = await source.dirOf?.(name);
  if (!presetRoot || !activeRoot) {
    return { source, preset: false };
  }
  if (activeRoot === presetRoot) {
    return { source, preset: true };
  }
  if (path.dirname(activeRoot) !== workspace.scope.paths.skills) {
    return { source, preset: false };
  }
  const entries = await readdir(activeRoot).catch(() => []);
  if (entries.length !== 1 || entries[0] !== 'SKILL.md') {
    return { source, preset: false };
  }
  const [body, original] = await Promise.all([source.load(name), presets.load(name)]);
  if (body !== null && body === original) {
    return { source: presets, preset: true };
  }
  return { source, preset: false };
}
