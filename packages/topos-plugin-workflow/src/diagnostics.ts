/**
 * 流程发现阶段的**诊断**：一份模板读不出来时，「它不可用」这件事的可见形态。
 *
 * 为什么需要这么个东西。`parse.ts` 对未知 frontmatter 键报错是对的——`whenToUse`
 * 拼成 `whenToUsee` 若被静默忽略，现象是「这个流程模型永远选不中」，与「我还没写
 * 这个流程」完全无法区分。但**发现**阶段若让这一次报错穿透出去，一份坏模板就打死
 * 整次扫描：为了让一个错误可见，把其余流程全弄没了。
 *
 * 于是降级：坏的那份不可用，其余照常加载。**降级的代价必须换来可见性**——否则就
 * 退回成了当初报错要防的静默忽略，而且更糟：现在连抛都不抛了。这个模块就是那份
 * 可见性的载体，三条纪律：
 *
 *  1. **说得出是哪个流程、哪一处不对。** `workflow` + `source` 定位到文件，`detail`
 *     保留解析器的原话——那句话里有拼错的键名与认识的键清单，是人唯一能据以自救的
 *     信息。把它压成"这份模板坏了"等于让人自己去猜，而拼错一个字母恰恰最难用肉眼发现。
 *  2. **任何失败都得有诊断**，不只 `WorkflowError`。读文件时的 `EACCES` 若没被记下来，
 *     现象与"这个流程不存在"一模一样——那正是本模块要消灭的失败形态。
 *  3. **纯逻辑，不认识文件系统。** 扫描在 `src/node/workflow-source.ts`，这里只定形状与
 *     聚合；`doctor`、启动提示、将来别的宿主用的都是同一份判定。
 *
 * **不分等级**（没有 warning / info）：诊断的语义是唯一的一条——「这个流程不可用」。
 * 造一个"能用但有点问题"的等级，得先有一种"部分可用"的流程，而现在没有。
 */
import type { WorkflowName } from './types.js';

/** 既不是 `WorkflowError` 也说不清来路的失败，统一挂这个码。 */
export const WORKFLOW_DIAGNOSTIC_UNKNOWN_CODE = 'workflow-unreadable';

/**
 * 一条诊断。**四个字段都是定位信息**，没有一个是可选的：少了任何一个，
 * 拿到诊断的人都得回到"自己去翻工作区找哪份模板坏了"。
 */
export interface WorkflowDiagnostic {
  /** 哪个流程。就是它在列表里**本该**出现的那个名字。 */
  readonly workflow: WorkflowName;
  /** 哪份文件。同名流程可能来自不同来源目录，只有名字定位不到。 */
  readonly source: string;
  /** `WorkflowError.code`，或 `workflow-unreadable`。给程序判。 */
  readonly code: string;
  /** 哪一处不对。解析器的原话，给人读。**不许是空串**。 */
  readonly detail: string;
}

export interface WorkflowDiagnosticInput {
  readonly workflow: WorkflowName;
  readonly source: string;
  readonly error: unknown;
}

/** 从 `WorkflowError` 上取码。不用 `instanceof` 之外的鸭子判定——那会把随便一个带 `code` 的对象当成解析错误。 */
function codeOf(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  return error instanceof Error && typeof code === 'string' && code !== ''
    ? code
    : WORKFLOW_DIAGNOSTIC_UNKNOWN_CODE;
}

function detailOf(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  // 空消息的错误确实存在（有人 `throw new Error()`）。此时宁可给一句"说不出原因"，
  // 也不能交出空串——空串在任何渲染里都等于这条诊断没出现过。
  return message.trim() === '' ? `读不出来，且没有给出原因（${String(error)}）` : message;
}

/** 把一次失败变成一条诊断。**纯函数**，不认识错误是从哪一步抛的。 */
export function toWorkflowDiagnostic(input: WorkflowDiagnosticInput): WorkflowDiagnostic {
  return Object.freeze({
    code: codeOf(input.error),
    detail: detailOf(input.error),
    source: input.source,
    workflow: input.workflow,
  });
}

function keyOf(item: WorkflowDiagnostic): string {
  return JSON.stringify([item.workflow, item.source, item.code, item.detail]);
}

/**
 * 汇总多来源的诊断（`doctor` 一次拿全）。
 *
 * **去重按四元组整体**：同一份文件被两个来源各扫一遍是重复，同一个流程的两种毛病
 * 不是。**按流程名排序**：两次运行的输出得一样，否则"上次那条诊断没了"分不清是修好了
 * 还是排序变了。同名时按 `source` 再按 `code` 排，理由相同。
 */
export function mergeWorkflowDiagnostics(
  ...groups: readonly (readonly WorkflowDiagnostic[])[]
): readonly WorkflowDiagnostic[] {
  const unique = new Map<string, WorkflowDiagnostic>();
  for (const group of groups) {
    for (const item of group) {
      const key = keyOf(item);
      if (!unique.has(key)) {
        unique.set(key, item);
      }
    }
  }
  const merged = [...unique.values()].sort(
    (left, right) =>
      left.workflow.localeCompare(right.workflow) ||
      left.source.localeCompare(right.source) ||
      left.code.localeCompare(right.code),
  );
  return Object.freeze(merged);
}

/**
 * 渲染成行（启动提示 / `doctor` 的输出）。
 *
 * 每行自带流程名、文件与原话：这些输出经常被单行摘出来贴进 issue，
 * 少了定位信息的一行诊断，读的人还得回头问"是哪个流程"。
 */
export function formatWorkflowDiagnostics(
  diagnostics: readonly WorkflowDiagnostic[],
): readonly string[] {
  return Object.freeze(
    diagnostics.map(
      (item) => `流程 ${item.workflow} 不可用（${item.source}）：${item.code} — ${item.detail}`,
    ),
  );
}
