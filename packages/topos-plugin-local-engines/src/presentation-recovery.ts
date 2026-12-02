import type { ExternalManager } from './task-manager.js';
import type { ExternalTask } from './task-types.js';

export interface ExternalPresentationRecoveryPort {
  /** 宿主重启后补回引擎轮次的脚注帧（`turn-footer-recovery.ts`）。 */
  readonly restoreFooters?: ((task: ExternalTask) => Promise<void>) | undefined;
}

/** 恢复插件任务索引与展示事实；单条损坏由宿主日志口接收，不阻断后续任务。 */
export async function recoverExternalPresentation(
  manager: ExternalManager,
  presentation: ExternalPresentationRecoveryPort,
  onFailure: (task: ExternalTask, error: unknown) => void = () => undefined,
): Promise<void> {
  await manager.recover();
  for (const task of await manager.repository.list()) {
    try {
      await presentation.restoreFooters?.(task);
    } catch (error) {
      onFailure(task, error);
    }
  }
}
