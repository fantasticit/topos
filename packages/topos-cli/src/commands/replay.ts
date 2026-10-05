/**
 * `topos replay <sessionId>`（tasks 5.4）。
 *
 * **投影本身住在 core**（`replayEvents`）：桌面端点开一个历史会话做的是同一件事，
 * 两边各写一份的下场是同一段历史在两个宿主里长得不一样。这里只管命令行这一路的
 * 取数、渲染与退出码。
 *
 * 这里把 `replayEvents` 再导出一次：它是本命令的公开面，搬家不该让调用方跟着改导入。
 */
import { openSessionLog, recoverPendingToolPresentations, replayEvents } from '@topos/core';
import type { SessionEvent, StoredRecord } from '@topos/core';
import type { AgentEvent } from '@topos/core/protocol';
import { projectConversationTextReplay } from '@topos/plugin-external-agent';

import { EXIT_CODES } from '../exit-codes.js';
import { markReplayRunFinished } from '../render/types.js';
import { asciiMode } from '../render/theme.js';
import { translateEvent } from '../view/translate.js';
import type { ViewEvent } from '../render/types.js';

import type { EnvTable } from './config.js';
import { resolveHome, resolveSettings } from './settings.js';
import { createPlainPrinter } from './plain.js';
import { openProcess, openWorkspace } from './runtime.js';
import type { CliIo } from '../cli.js';

export { replayEvents };

type ReplayOptions = NonNullable<Parameters<typeof replayEvents>[1]>;

/**
 * 给 `run.model` 前插入只活在本次函数调用里的投影标记。
 *
 * 标记是否可信不看 `extType`、payload 或投影出的 notice 字段，只看对象身份；会话日志里的
 * 普通事件即使逐字段伪造得完全一样，也不可能出现在这两张本地 `Map` 里。
 */
function markRunBoundaries(
  records: readonly StoredRecord<SessionEvent>[],
  projectExtension: ReplayOptions['projectExtension'],
): {
  readonly records: readonly StoredRecord<SessionEvent>[];
  readonly runIdOf: (event: AgentEvent) => string | undefined;
  readonly projectExtension: NonNullable<ReplayOptions['projectExtension']>;
} {
  const runIdsBySource = new Map<Extract<SessionEvent, { type: 'extension' }>, string>();
  const runIdsByProjection = new Map<AgentEvent, string>();
  const occupiedSeqs = new Set(records.map((record) => record.seq));
  let markerSeq = -1;
  const nextMarkerSeq = (): number => {
    while (occupiedSeqs.has(markerSeq)) {
      markerSeq -= 1;
    }
    const selected = markerSeq;
    occupiedSeqs.add(selected);
    markerSeq -= 1;
    return selected;
  };
  const marked = records.flatMap((record): readonly StoredRecord<SessionEvent>[] => {
    if (record.value.type !== 'run.model') {
      return [record];
    }
    const marker: Extract<SessionEvent, { type: 'extension' }> = {
      type: 'extension',
      extType: 'topos.cli.replay-run-source',
      payload: {},
    };
    runIdsBySource.set(marker, record.value.runId);
    return [{ seq: nextMarkerSeq(), value: marker }, record];
  });
  return {
    records: marked,
    runIdOf: (event) => runIdsByProjection.get(event),
    projectExtension: (event, messageId) => {
      const runId = runIdsBySource.get(event);
      if (runId === undefined) {
        return projectExtension?.(event, messageId);
      }
      const marker: AgentEvent = { type: 'notice', level: 'info', message: '' };
      runIdsByProjection.set(marker, runId);
      return [marker];
    },
  };
}

/** 用日志里已有的 `run.model` 边界为回放工具事件补齐真实运行归属。 */
export function replayViewEvents(
  records: readonly StoredRecord<SessionEvent>[],
  options: ReplayOptions = {},
): readonly ViewEvent[] {
  const marked = markRunBoundaries(records, options.projectExtension);
  let runId: string | undefined;
  const events = replayEvents(marked.records, {
    ...options,
    projectExtension: marked.projectExtension,
  });
  const replayFinish = events[events.length - 1];
  return events.flatMap((event): readonly ViewEvent[] => {
    const boundaryRunId = marked.runIdOf(event);
    if (boundaryRunId !== undefined) {
      runId = boundaryRunId;
      return [];
    }
    const view = translateEvent(event, { runId });
    if (view === undefined) {
      return [];
    }
    if (event === replayFinish && view.kind === 'run-finished') {
      return [
        markReplayRunFinished({
          ...view,
          summary: { ...view.summary, turns: records.length },
        }),
      ];
    }
    return [view];
  });
}

export interface ReplayDeps {
  readonly io: CliIo;
  readonly env: EnvTable;
  /** 用户主目录（引导文件的落点）。**测试注入的就是它**，生产取 `os.homedir()`。 */
  readonly homedir?: string;
}

export async function replayCommand(sessionId: string, deps: ReplayDeps): Promise<number> {
  const runtime = openProcess({
    home: resolveHome(deps.env, { homedir: deps.homedir }),
    ...(deps.homedir === undefined ? {} : { homedir: deps.homedir }),
    env: deps.env,
  });
  try {
    const config = await resolveSettings(runtime, deps.env);
    const workspaceId = config.workspaceId;
    const workspace = await openWorkspace(runtime, {
      userId: config.userId,
      workspaceId,
      createIfMissing: false,
    });
    try {
      const log = openSessionLog({ store: workspace.events, sessionId });
      await recoverPendingToolPresentations({ log }).catch((error: unknown) => {
        deps.io.err(
          `会话展示信息恢复失败，已保留待恢复状态：${error instanceof Error ? error.message : String(error)}`,
        );
      });
      const records = await log.records();
      if (records.length === 0) {
        deps.io.err(`会话 ${sessionId} 在工作区 ${workspaceId} 里没有任何记录。`);
        return EXIT_CODES.USAGE;
      }
      const printer = createPlainPrinter(deps.io.out, asciiMode(deps.env as NodeJS.ProcessEnv));
      for (const view of replayViewEvents(records, {
        projectExtension: projectConversationTextReplay,
      })) {
        printer.handle(view);
      }
      return EXIT_CODES.OK;
    } finally {
      workspace.dispose();
    }
  } catch (error: unknown) {
    deps.io.err(error instanceof Error ? error.message : String(error));
    return EXIT_CODES.USAGE;
  } finally {
    runtime.dispose();
  }
}
