import type { SessionContext } from '@topos/core';
import type { AgentEvent } from '@topos/core/protocol';
import {
  createExternalPresentation as createOwnedPresentation,
  presentationRunId,
  restoreExternalFileVersions,
  type ExternalFileLibrary,
  type ExternalTask,
} from '@topos/plugin-external-agent';
import {
  EXTERNAL_FILE_NOTICE_CODE,
  createFileNoticeGate,
  externalFileNoticeOf,
} from './external-file-notice.js';
import { publishExternalFile } from './external-output-files.js';
import type { ExternalFileProvenance } from './external-file-scope.js';

interface Options {
  readonly openSession: (workspaceId: string, sessionId: string) => Promise<SessionContext>;
  readonly emit: (task: ExternalTask, event: AgentEvent) => void;
  /** 插件交来的入库端口：入库与版本链经插件间调用归资料库插件，宿主不认识它。 */
  readonly files: ExternalFileLibrary;
}

/** Host 只具体化会话、文件读取与实时帧端口；入库经插件交来的端口。 */
export function createExternalPresentation(options: Options) {
  const io = presentationIo(options);
  const presentation = createOwnedPresentation({
    ...options,
    record: io.record,
    files: io.files,
    forgetFiles: io.forget,
  });
  return {
    ...presentation,
    restoreVersions: (task: ExternalTask) =>
      restoreExternalFileVersions(task, options.openSession, io.record, options.files),
  };
}

/** Host 文件 I/O 适配器；TaskEvent 的解释与轮次状态均由插件拥有。 */
export function presentationIo(options: Options) {
  async function record(task: ExternalTask, events: readonly AgentEvent[], instructionId?: string) {
    if (events.length === 0) {
      return;
    }
    const owner = await options.openSession(task.workspaceId, task.ownerSessionId);
    await owner.log.append(
      events.map((event) => ({
        type: 'extension' as const,
        extType: 'topos.external-agent.frame',
        at: Date.now(),
        payload: {
          taskId: task.id,
          instructionId: instructionId ?? task.current?.id ?? presentationRunId(event),
          event,
        },
      })),
    );
    for (const event of events) {
      options.emit(task, event);
    }
  }

  const notices = createFileNoticeGate();
  async function files(
    task: ExternalTask,
    instruction: string,
    paths: readonly string[],
    provenance: ExternalFileProvenance = 'mention',
  ) {
    let succeeded = true;
    const owner = await options.openSession(task.workspaceId, task.ownerSessionId);
    for (const file of new Set(paths)) {
      try {
        const published = await publishExternalFile(
          owner,
          task,
          instruction,
          file,
          provenance,
          options.files,
        );
        if (published === undefined) {
          continue;
        }
        notices.forgetFile(task.id, published.source, provenance);
        // 帧由资料库插件造好随入库结果返回；归属显式记为这一轮，不从帧里猜。
        await record(task, published.frames, instruction);
      } catch (error) {
        succeeded = false;
        if (!notices.shouldWarn(task.id, instruction, file, error, provenance)) {
          continue;
        }
        await record(task, [previewSkippedNotice(file, error)]);
      }
    }
    return succeeded;
  }

  return { record, files, forget: (instruction: string) => notices.forgetTurn(instruction) };
}

function previewSkippedNotice(file: string, error: unknown): AgentEvent {
  return {
    type: 'notice',
    level: 'warn',
    code: EXTERNAL_FILE_NOTICE_CODE,
    message: externalFileNoticeOf(file, error),
  };
}
