/**
 * 诊断信息导出这一段的**取数那一层**：`diagnostics.targets` / `.export` / `.reveal-export`。
 *
 * ## 三条各回答一个问题
 *
 *  - `targets`——**有哪些可挑的**。宿主扫盘上的定时任务与对话，不读任何一份完整日志。
 *  - `export`——**把挑中的那些原样交出去**，回它落在哪、有多大。
 *  - `reveal-export`——**把落点打开给用户看**。
 *
 * ## 落点由宿主定，界面一个路径都不传
 *
 * 与 `workspace.upload` 同一条裁决。回执里那串路径原样摆给用户看——他下一步要做的
 * 正是去那个位置把文件取出来。
 *
 * ## 失败一律往上抛
 *
 * 与 `automation-commands.ts` 同一条纪律：`catch { return 空 }` 会让一次故障与
 * 「这台机器上一条都没有」在屏幕上完全同形，而两者的下一步毫无关系。
 *
 * ## 认不出的字段一律降级成"没有"，不猜
 *
 * 宿主日后多给一位、少给一位都不该让这一屏白掉。缺席的计数取 0、缺席的文字取空串，
 * 而**界面据空串决定不摆那一格**——不是摆一个编出来的默认值。
 */
import type {
  DiagnosticsExportView,
  DiagnosticsSelectionView,
  DiagnosticsSessionTargetView,
  DiagnosticsTargetsView,
  DiagnosticsTaskTargetView,
} from '../model/diagnostics-view.js';

export const DIAGNOSTICS_TARGETS = 'automation.diagnostics.targets';
export const DIAGNOSTICS_EXPORT = 'automation.diagnostics.export';
export const DIAGNOSTICS_REVEAL_EXPORT = 'automation.diagnostics.reveal-export';

export interface DiagnosticsControlPort {
  callControl(method: string, params?: Record<string, unknown>): Promise<unknown>;
}

function recordOf(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

function stringOf(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function countOf(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function rowsOf(value: unknown): readonly Record<string, unknown>[] {
  return Array.isArray(value) ? value.map(recordOf) : [];
}

function taskTargetOf(raw: Record<string, unknown>): DiagnosticsTaskTargetView {
  return {
    taskId: stringOf(raw.taskId),
    // 名字读不出来时退回标识：那是这份配置唯一还说得出的东西，总好过一行空白。
    name: stringOf(raw.name) === '' ? stringOf(raw.taskId) : stringOf(raw.name),
    enabled: raw.enabled === true,
    // **缺席原样传下去**：`countOf` 会把它压成 0，而 0 在界面上是「尚无运行记录」
    // ——一句肯定的假话。这一格的三档（有几条 / 一条没有 / 没取到）必须都过得来。
    ...(typeof raw.runCount === 'number' && Number.isFinite(raw.runCount)
      ? { runCount: raw.runCount }
      : {}),
    unreadable: stringOf(raw.unreadable),
  };
}

function sessionTargetOf(raw: Record<string, unknown>): DiagnosticsSessionTargetView {
  return {
    sessionId: stringOf(raw.sessionId),
    workspaceId: stringOf(raw.workspaceId),
    createdAt: countOf(raw.createdAt),
    title: stringOf(raw.title),
    automationTaskId: stringOf(raw.automationTaskId),
  };
}

/** 拉一张可挑的清单。**标识为空的行一律丢掉**——勾不中的一行只会让人以为界面坏了。 */
export async function loadDiagnosticsTargets(
  port: DiagnosticsControlPort,
): Promise<DiagnosticsTargetsView> {
  const raw = recordOf(await port.callControl(DIAGNOSTICS_TARGETS, {}));
  return {
    tasks: rowsOf(raw.tasks)
      .map(taskTargetOf)
      .filter((one) => one.taskId !== ''),
    sessions: rowsOf(raw.sessions)
      .map(sessionTargetOf)
      .filter((one) => one.sessionId !== ''),
    unreadableWorkspaces: Array.isArray(raw.unreadableWorkspaces)
      ? raw.unreadableWorkspaces.map(stringOf).filter((one) => one !== '')
      : [],
  };
}

/**
 * 导出选中的那些，回**它落在哪**。
 *
 * **路径读不出来就当这次没成**：一句"已导出"配一个空白的位置，等于让用户自己去猜
 * 文件在哪，而那比报一次失败糟得多。
 */
export async function exportDiagnostics(
  port: DiagnosticsControlPort,
  selection: DiagnosticsSelectionView,
): Promise<DiagnosticsExportView> {
  /*
   * **两组一律照原样发出去，空数组也发。**
   *
   * 宿主那边"两样都缺席"是全导。只勾了对话、一条定时任务都没勾的那一次，如果把空
   * 数组省掉，发出去的就变成"我没表达过选择"——于是他勾了两条对话，拿回来的是这台
   * 机器上的全部任务正文。
   */
  const raw = recordOf(
    await port.callControl(DIAGNOSTICS_EXPORT, {
      taskIds: [...selection.taskIds],
      sessionIds: [...selection.sessionIds],
    }),
  );
  const target = stringOf(raw.path);
  if (target === '') {
    /*
     * 第三段**不许指回用户此刻正站着的这一页**：这条消息只在「设置 → 诊断」里显示得
     * 出来，让他"去设置 → 诊断"等于原地打转（`control/rules/user-facing-copy.md`：写下一步
     * 之前先去界面上把那个动作点一遍）。
     */
    throw new Error(
      '诊断信息已导出，但后台服务没有回报它的存放位置，因此无法为您指出这份文件在哪。' +
        '请重试一次；若仍然如此，请退出并重新打开应用后再试。',
    );
  }
  return {
    path: target,
    taskCount: countOf(raw.taskCount),
    runCount: countOf(raw.runCount),
    sessionCount: countOf(raw.sessionCount),
    bytes: countOf(raw.bytes),
  };
}

/** 打开诊断信息所在的位置。**回执不看**：能不能打开由宿主说，失败会抛。 */
export async function revealDiagnostics(port: DiagnosticsControlPort): Promise<void> {
  await port.callControl(DIAGNOSTICS_REVEAL_EXPORT, {});
}
