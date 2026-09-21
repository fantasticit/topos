import type { SessionContext } from '@topos/core';
import type { QueuedInput } from './types.js';
import { externalFileReferences } from './external-file-references.js';
import { externalSkillReferences } from './external-skill-references.js';

export interface ExternalInputReferences {
  readonly snapshot: NonNullable<QueuedInput['externalInputSnapshot']>;
  readonly deliveredText: string;
}

/** 把 Topos 引用转换成外部运行时可读的稳定交付文本。 */
export async function prepareExternalInputReferences(
  owner: SessionContext,
  sessionId: string,
  sourceText: string,
  userId: string,
  previous?: QueuedInput['externalInputSnapshot'],
): Promise<ExternalInputReferences> {
  /*
   * **技能那一步每次都跑，哪怕快照命中。**
   *
   * 文件引用复用快照是有正当理由的：那一步把字节**物理拷贝**成了交付副本，spec 明文
   * 裁过「排队期间原文件被改或被删，不影响已经形成的副本」。技能这一侧**没有副本，
   * 交出去的是一条活路径**——排队期间用户把它删了或改了名，重放时既不报错也不重解析，
   * 外部 Agent 拿到一条死路径，正是这条变换要避免的「更难查的失败」。
   *
   * 所以顺序是：先做廉价的技能校验（它同时挡下"技能名打错一个字母"，避免白写一份
   * 最多 64 MiB 的文件副本），再决定文件那一段要不要复用快照。校验通过就说明技能还在、
   * 目录没变，快照里那段旧路径因此仍然成立。
   */
  const withSkills = await externalSkillReferences(owner, sourceText);
  const deliveredText =
    previous?.sessionId === sessionId &&
    previous.workspaceId === owner.workspace.workspaceId &&
    previous.sourceText === sourceText
      ? previous.deliveredText
      : await externalFileReferences(owner, withSkills, userId);
  return {
    deliveredText,
    snapshot: {
      sessionId,
      workspaceId: owner.workspace.workspaceId,
      sourceText,
      deliveredText,
    },
  };
}
