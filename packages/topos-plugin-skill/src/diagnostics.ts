import {
  openWorkspaceContext,
  type PluginProcessContext,
  type ProcessContext,
  type WorkspaceContext,
} from '@topos/core';
import { workspaceSkillSource } from './runtime.js';

export interface SkillFacts {
  readonly discovered: boolean;
  readonly names: readonly string[];
  readonly detail: string;
}

export type SkillLister = (workspace: WorkspaceContext) => { list(): Promise<readonly string[]> };

/** 自检只读指定工作区；默认与运行时使用同一份三层技能来源。 */
export async function probeSkills(input: {
  readonly runtime: ProcessContext;
  readonly userId: string;
  readonly workspaceId: string;
  readonly skillsOf?: SkillLister;
}): Promise<SkillFacts> {
  try {
    const workspace = await openWorkspaceContext(input.runtime, {
      userId: input.userId,
      workspaceId: input.workspaceId,
      createIfMissing: false,
    });
    try {
      const names = await (input.skillsOf ?? workspaceSkillSource)(workspace).list();
      return {
        discovered: true,
        names,
        detail: names.length === 0 ? '工作区里没有技能目录' : `${names.length} 个`,
      };
    } finally {
      workspace.dispose();
    }
  } catch (error: unknown) {
    return {
      discovered: false,
      names: [],
      detail: error instanceof Error ? error.message : String(error),
    };
  }
}

export async function collectSkillDiagnostic(
  context: PluginProcessContext,
): Promise<SkillFacts & { readonly label: string }> {
  const raw = context.adapters.host;
  if (
    typeof raw !== 'object' ||
    raw === null ||
    !('userId' in raw) ||
    typeof raw.userId !== 'string' ||
    !('selectedWorkspaceId' in raw) ||
    typeof raw.selectedWorkspaceId !== 'string'
  ) {
    return {
      label: '技能',
      discovered: false,
      names: [],
      detail: '请先选择工作空间，再检查技能目录。',
    };
  }
  return {
    label: '技能',
    ...(await probeSkills({
      runtime: context.process,
      userId: raw.userId,
      workspaceId: raw.selectedWorkspaceId,
    })),
  };
}
