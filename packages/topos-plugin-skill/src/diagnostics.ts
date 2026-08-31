import {
  openWorkspaceContext,
  type PluginProcessContext,
  type PluginDiagnosticSnapshot,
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

/** 详情只展示插件明确公开的技能名称，并保持在诊断协议的文本长度限制内。 */
function catalogDetail(facts: SkillFacts): string {
  if (!facts.discovered || facts.names.length === 0) {
    return facts.detail;
  }
  const names = facts.names.join('、');
  return names.length <= 3000
    ? `可用技能：${names}`
    : `可用技能（部分）：${names.slice(0, 3000)}…。完整目录请在插件页查看。`;
}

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
): Promise<SkillFacts & PluginDiagnosticSnapshot> {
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
      presentation: {
        label: '技能',
        summary: '未选择工作空间',
        detail: '请先选择工作空间，再检查技能目录。',
      },
    };
  }
  const facts = await probeSkills({
    runtime: context.process,
    userId: raw.userId,
    workspaceId: raw.selectedWorkspaceId,
  });
  return {
    label: '技能',
    ...facts,
    presentation: {
      label: '技能',
      summary: facts.discovered ? `已发现 ${facts.names.length} 项` : '目录检查失败',
      detail: catalogDetail(facts),
    },
  };
}
