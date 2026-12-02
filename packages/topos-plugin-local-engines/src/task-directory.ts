import type { DispatchExternalTask, ExternalTask } from './task-types.js';
import type { ExecutionDirectory, WorkspaceManager } from './workspace.js';

/**
 * 新任务的执行目录：模型优先任务直接用工作区根（用户裁决：直接在工作区改），不经工作区管理器；
 * 其余交给工作区管理器（本插件的最小实现不建隔离目录，见 `node/workspace.ts`）。
 */
export function prepareTaskDirectory(
  workspace: WorkspaceManager,
  id: string,
  request: Pick<DispatchExternalTask, 'project' | 'inPlace'>,
): Promise<ExecutionDirectory> {
  if (request.inPlace === true) {
    return Promise.resolve({ project: request.project, cwd: request.project, inPlace: true });
  }
  return workspace.prepare(id, request.project);
}

export function taskAtInstruction(task: ExternalTask, instructionId: string): ExternalTask {
  const directory =
    task.turns?.find((turn) => turn.id === instructionId)?.directory ??
    task.previousDirectory ??
    task.directory;
  return directory === task.directory ? task : { ...task, directory };
}
