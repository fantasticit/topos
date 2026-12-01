/**
 * **外部任务在会话里的呈现：落盘与推送都经平台的通用呈现端口（U18）。**
 *
 * 状态机（Provider 事件 → agent 帧）一直归本插件（`live-presentation.ts`）；这里把原先由
 * 宿主实现的那一半 I/O 收回来：帧经 `PluginSessionPresenter.present()` 落成本插件命名空间
 * 的 `presentation` 扩展事件并推给在线客户端，重放由 core 原样展开，宿主既不解释帧，也
 * 不再持有本插件的投影器。文件认领与读字节同样在这里（`output-files.ts`），入库仍经插件间
 * 调用交给资料库插件。
 *
 * 这些帧**永不进模型**（平台封存 `none`）；需要模型读到的结论走本插件自己的 `result` /
 * `message` 事件，它们在写入时内联封存模型判定。
 */
import type { SessionContext } from '@topos/core';
import type { AgentEvent } from '@topos/core/protocol';
import type { PluginPresentOptions, PluginSessionPresenter } from '@topos/plugin-node-api';

import type { ExternalFileLibrary } from '../file-library.js';
import { restoreExternalFileVersions } from '../file-versions.js';
import { createExternalPresentation as createOwnedPresentation } from '../live-presentation.js';
import { createMemberActivityRouter, type MemberActivityRouter } from '../member-activity.js';
import { presentationRunId } from '../presentation-frame.js';
import type { ExternalPresentationRecoveryPort } from '../presentation-recovery.js';
import type { ExternalTask } from '../task-types.js';
import {
  createFileNoticeGate,
  EXTERNAL_FILE_NOTICE_CODE,
  externalFileNoticeOf,
} from './file-notice.js';
import type { ExternalFileProvenance } from './file-scope.js';
import { publishExternalFile } from './output-files.js';
import { restoreExternalTurnFooters } from '../turn-footer-recovery.js';
import { externalMessageEvent } from '../conversation-message.js';
import type { ExternalOwnedRuntimeOptions, ExternalRuntimeBaseOptions } from './host-runtime.js';

export interface ExternalSessionPresentationOptions {
  readonly openSession: (workspaceId: string, sessionId: string) => Promise<SessionContext>;
  readonly presenter: PluginSessionPresenter;
  /** 入库端口：经插件间调用归资料库插件；缺席时以可识别的不可用错误失败。 */
  readonly files: ExternalFileLibrary;
  /**
   * 成员任务的过程流出口（执行导轨 B1，`member-activity.ts`）：成员任务的帧交给派活方，
   * 只落盘、不推给在线客户端。
   */
  readonly memberActivity?: MemberActivityRouter | undefined;
}

/** 本插件回读自己呈现记录时用的载荷：哪一个任务、哪一轮。 */
export type ExternalPresentationPayload = {
  readonly taskId: string;
  readonly instructionId: string;
};

function targetOf(task: ExternalTask) {
  return { sessionId: task.ownerSessionId, workspaceId: task.workspaceId };
}

function optionsOf(
  task: ExternalTask,
  event: AgentEvent,
  instructionId: string | undefined,
  delivery: PluginPresentOptions['delivery'],
  carried = false,
): PluginPresentOptions {
  const runId = instructionId ?? task.current?.id ?? presentationRunId(event) ?? task.id;
  const payload: ExternalPresentationPayload = { taskId: task.id, instructionId: runId };
  return {
    runId,
    payload,
    delivery,
    // 成员任务的过程由派活方画在它的卡里：这里只留作记录，转录（实时与重放）都不出现。
    ...(carried ? { transcript: false as const } : {}),
    // 派活方给的归并键原样带上：它据此把这些帧并到自己的卡片上（例如团队成员卡）。
    ...(task.correlationKey === undefined ? {} : { correlation: { key: task.correlationKey } }),
  };
}

/** 一帧一条记录：参数接收进度按记录合并（宿主的 `compactPresentationPending`）。 */
export function presentationIo(options: ExternalSessionPresentationOptions) {
  async function record(task: ExternalTask, events: readonly AgentEvent[], instructionId?: string) {
    // 成员任务的过程交给派活方画进它的卡里；这里只留作记录（`transcript: false`）。
    const carried = options.memberActivity?.route(task, events) === true;
    for (const event of events) {
      await options.presenter.present(
        targetOf(task),
        [event],
        optionsOf(task, event, instructionId, 'both', carried),
      );
    }
  }

  function emit(task: ExternalTask, event: AgentEvent): void {
    if (options.memberActivity?.route(task, [event]) === true) {
      return;
    }
    // 只推送、不落盘的过程帧（流式增量）：送不到不影响事实，失败只记不抛。
    void options.presenter
      .present(targetOf(task), [event], optionsOf(task, event, undefined, 'live'))
      .catch(() => undefined);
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

  return {
    record,
    emit,
    files,
    forget: (instruction: string) => notices.forgetTurn(instruction),
  };
}

/** 任务呈现状态机 + 恢复端口；宿主只交会话打开与呈现端口。 */
export function createExternalSessionPresentation(options: ExternalSessionPresentationOptions) {
  const io = presentationIo(options);
  const presentation = createOwnedPresentation({
    openSession: options.openSession,
    record: io.record,
    emit: io.emit,
    files: io.files,
    forgetFiles: io.forget,
  });
  const recovery: ExternalPresentationRecoveryPort = {
    restoreFooters: (task) => restoreExternalTurnFooters(task, options.openSession, io.record),
    restoreFiles: presentation.restoreFiles,
    restoreVersions: (task: ExternalTask) =>
      restoreExternalFileVersions(task, options.openSession, io.record, options.files),
  };
  return { ...presentation, ...recovery };
}

function previewSkippedNotice(file: string, error: unknown): AgentEvent {
  return {
    type: 'notice',
    level: 'warn',
    code: EXTERNAL_FILE_NOTICE_CODE,
    message: externalFileNoticeOf(file, error),
  };
}

/**
 * 把宿主交来的 I/O 端口与本插件自建的呈现拼成完整运行时选项。组合根没签发呈现端口
 * （例如命令行）时原样返回：过程帧不呈现，结论仍经本插件的结论事件进对话。
 */
export function withSessionPresentation(
  host: ExternalRuntimeBaseOptions,
  presenter: PluginSessionPresenter | undefined,
  files: ExternalFileLibrary,
): ExternalOwnedRuntimeOptions {
  if (presenter === undefined) {
    return host;
  }
  const memberActivity = createMemberActivityRouter();
  const presentation = createExternalSessionPresentation({
    openSession: host.openSession,
    presenter,
    files,
    memberActivity,
  });
  return {
    ...host,
    memberActivity,
    observeExecution: presentation.observe,
    resultReady: presentation.complete,
    presentationRecovery: presentation,
    // 消息事件已由本插件落盘（带封存判定）；这里只把同一句推给在线客户端。
    publishedMessage: (task, message) => {
      void presenter
        .present(
          targetOf(task),
          [externalMessageEvent(message.id, task.profile.name, message.text, true, true)],
          { runId: task.current?.id ?? task.id, delivery: 'live' },
        )
        .catch(() => undefined);
    },
    notify: (task, event) => {
      if (
        task.delivery === 'conversation' &&
        (event?.kind === 'error' || event?.kind === 'terminal')
      ) {
        void presentation.failed(task, event);
      }
      host.notify(task, event);
    },
  };
}
