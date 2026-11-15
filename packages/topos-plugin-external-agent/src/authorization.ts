import type { InputRequest, InputResponder } from '@topos/core';
import type { AuthorizeTask, TaskAuthorization } from './task-types.js';

export function externalAuthorizationRequest(request: TaskAuthorization): InputRequest {
  const { task } = request;
  const git = task.directory.git;
  const taskText =
    task.task +
    (request.instruction === undefined ? '' : `\n\n本次追加指令：\n${request.instruction}`);
  const plain = task.directory.isolated
    ? '本任务使用独立目录，可与其他任务并行；原文件保留，不自动合并产物。'
    : '共享目录任务按目录串行执行。';
  const baseline =
    git === undefined
      ? plain
      : `Git 基线：${git.head}\n任务分支：${git.taskBranch}\n不复制源目录未提交修改。`;
  const access =
    task.access?.level === 'workspace-write'
      ? '允许代码代理修改工作目录。各代理按自身的权限模式执行，Topos 不逐项审批内部调用。'
      : '本任务完全访问。外部 CLI 使用内置工具执行操作，Topos 不逐项审批内部调用。工作目录与工作树不构成强制沙箱。';
  const network = task.access?.allowNetwork ? ' 本任务允许联网下载依赖和运行验证。' : '';
  const fence = '`'.repeat(
    Math.max(3, ...[...taskText.matchAll(/`+/gu)].map((match) => match[0].length + 1)),
  );
  const details =
    `Agent：${task.profile.name}\n程序：${task.profile.command}\n模型：${task.profile.model ?? 'CLI 默认'}\n项目目录：${task.directory.project}\n实际执行目录：${task.directory.cwd}\n${baseline}`.replaceAll(
      '\n',
      '  \n',
    );
  return {
    type: 'input',
    prompt: `授权外部任务\n\n${details}\n\n任务：\n\n${fence}\n${taskText}\n${fence}\n\n执行权限：${access}${network} 授权仅在当前宿主生命周期内对本任务有效。\n\n授权指纹：${request.fingerprint}`,
    choices: [
      { id: 'reject', label: '暂不执行' },
      { id: 'authorize-task', label: '授权并执行' },
    ],
  };
}

export function inputTaskAuthorizer(
  ask: InputResponder | undefined,
  signal?: AbortSignal,
): AuthorizeTask {
  return async (request) => {
    if (ask === undefined || signal?.aborted === true) {
      return false;
    }
    const answer = await ask(externalAuthorizationRequest(request), { signal });
    return (
      !signal?.aborted && answer.outcome === 'answered' && answer.choiceId === 'authorize-task'
    );
  };
}

/** 只由宿主的直接用户 @ 提交调用；模型委派与无人值守入口不能借用。 */
export function directMessageAuthorizer(
  recordAuthorization: (request: TaskAuthorization) => Promise<void>,
  signal: AbortSignal,
  unattended: boolean,
): AuthorizeTask {
  return async (request) => {
    if (unattended || signal.aborted) {
      return false;
    }
    await recordAuthorization(request);
    return !signal.aborted;
  };
}
