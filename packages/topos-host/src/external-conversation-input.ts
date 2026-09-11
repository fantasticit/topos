import path from 'node:path';
import { realpath, stat } from 'node:fs/promises';
import type { SessionContext } from '@topos/core';
import { readExternalConfig, type AgentAddress } from '@topos/plugin-external-agent';
import type { ToposHost } from './host.js';
import type { QueuedInput } from './types.js';
import { externalRuntimeFor } from './external-agent-runtime.js';
import { externalFileReferences } from './external-file-references.js';
import { externalSkillReferences } from './external-skill-references.js';
import { HostError } from './errors.js';

export interface ConversationInput {
  readonly snapshot: NonNullable<QueuedInput['externalInputSnapshot']>;
  readonly owner: SessionContext;
  readonly project: string;
  readonly address: AgentAddress;
}

/** 提交确认前验证，拒绝时由现有客户端提交失败路径恢复完整草稿。 */
export async function prepareConversationInput(
  host: ToposHost,
  sessionId: string,
  input: QueuedInput,
  address: AgentAddress,
): Promise<ConversationInput> {
  if (input.preapproval !== undefined) {
    throw new Error('自动提交不能使用直接 @ 授权，请通过外部任务委派入口执行。');
  }
  const profile = (await readExternalConfig(host.process.docs)).profiles.find(
    (item) => item.id === address.agent && item.enabled,
  );
  if (profile === undefined) {
    throw new Error('外部 Agent 不存在或已停用，请检查插件配置。');
  }
  const runtime = externalRuntimeFor(host);
  await runtime.ready;
  const owner = await runtime.openSession(host.sessions.require(sessionId).workspaceId, sessionId);
  const supplied = input.externalProject?.trim();
  if (supplied && !path.isAbsolute(supplied)) {
    throw new Error('请输入绝对目录，或留空使用当前工作区目录。');
  }
  const project = await projectDirectory(supplied || owner.workspace.scope.root);
  const previous = input.externalInputSnapshot;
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
  const withSkills = await externalSkillReferences(owner, address.text);
  const deliveredText =
    previous?.sessionId === sessionId &&
    previous.workspaceId === owner.workspace.workspaceId &&
    previous.sourceText === input.text
      ? previous.deliveredText
      : await externalFileReferences(owner, withSkills, host.userId);
  return {
    owner,
    project,
    address: { ...address, text: deliveredText },
    snapshot: {
      sessionId,
      workspaceId: owner.workspace.workspaceId,
      sourceText: input.text,
      deliveredText,
    },
  };
}

async function projectDirectory(directory: string): Promise<string> {
  try {
    const target = await realpath(directory);
    if ((await stat(target)).isDirectory()) {
      return target;
    }
  } catch {
    // 在提交确认前给出可操作的错误，不把目录失败留给后台执行。
  }
  throw new HostError(
    'INVALID_PARAMS',
    '执行目录不可用。目录可能不存在或当前无法访问，请更正目录后重试。',
    { rpcCode: -32602 },
  );
}
