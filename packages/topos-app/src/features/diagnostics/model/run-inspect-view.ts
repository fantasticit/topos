/**
 * inspect 的**派生那一层**：`RunDetail` → 诊断页要的形状，外加失败归因与下一步。
 *
 * ## 归因吃 `RunDetail`，不自己再划一遍段
 *
 * 「哪些事件属于这次运行」只有 `inspectRun` 一个答案：它按位置界定范围，并且识别
 * 同一 `runId` 重开与两次运行交错（design D3），识别不了的还会报出告警。归因这一侧
 * 再扫一遍日志的话，必然要另立一套更简单的段落语义（`run.model` 开、`run.settled` 闭），
 * 于是同一份日志有了两种分段——**而分歧的形态是数字变得莫名其妙，没有任何东西会报错**。
 * 所以这一层把 core 划好的那一段直接喂给 `attributeRunFailure`：归因只做归因。
 *
 * ## 一个字的措辞都不在这里
 *
 * 说法全部来自 `failureRemedyOf`（`@topos/doctor` 那一半），命令行与桌面读同一句话。
 * **只有按平台分叉的那段沙箱说明例外**——它是部署知识，住在宿主的 `sandboxRemedyOf`，
 * 由 RPC 带过来（webview 里拿不到平台）。这一层负责把它接上去，不负责编它。
 */
import type {
  RankEntry,
  RunDetail,
  RunInspectWarning,
  RunToolCall,
} from '@topos/core/observability';
import { rankOf } from '@topos/core/observability';
import type { RunStatus } from '@topos/core/protocol';
import type { FailureCause, RunFailureInput } from '@topos/doctor';
import { attributeRunFailure, failureRemedyOf } from '@topos/doctor';

export interface FailureAdvice {
  readonly cause: FailureCause;
  /** 发生了什么，一句话。来自 `failureRemedyOf`。 */
  readonly what: string;
  /** 下一步，逐条列。**沙箱那一类的末尾接着宿主给的平台说明**。 */
  readonly next: readonly string[];
  readonly runErrorCode?: string;
  readonly toolErrorCode?: string;
  readonly interruptedBy?: string;
}

export interface RunInspectView {
  readonly runId: string;
  readonly model?: string;
  readonly status?: RunStatus;
  /** 这一段里开过几轮。**靠位置推断**（design D3），因为轮次留痕不带 `runId`。 */
  readonly turns: number;
  /** 发起过几次模型请求。 */
  readonly steps?: number;
  readonly toolCalls: readonly RunToolCall[];
  readonly toolRank: readonly RankEntry[];
  /**
   * **自己烧的**。缺席即这次运行一条记账都没有——「没有数据」不是 0。
   *
   * 与下面那个分开是 design D4，不是排版偏好：只给总数的话，"这一轮我自己其实没干
   * 什么、全是派生运行在跑"这个判断做不出来。
   */
  readonly ownTotal?: number;
  /** **含派出去的**：自己的 + 递归汇总所有子会话的。 */
  readonly grandTotal?: number;
  /** 差额，也就是派出去的那部分烧掉的。两个数字缺一个时它也缺席。 */
  readonly delegatedTotal?: number;
  readonly childCount: number;
  readonly warnings: readonly RunInspectWarning[];
  readonly advice?: FailureAdvice;
}

/** 四项之和。**算出来的，不另存一份**——两份真相迟早对不上且没有东西会报错。 */
function sumOf(totals: RunDetail['ownTokens']): number | undefined {
  if (totals === undefined) {
    return undefined;
  }
  return (
    totals.inputTokens + totals.outputTokens + totals.cacheReadTokens + totals.cacheWriteTokens
  );
}

function toolRankOf(calls: readonly RunToolCall[]): readonly RankEntry[] {
  const counts: Record<string, number> = {};
  for (const call of calls) {
    counts[call.name] = (counts[call.name] ?? 0) + 1;
  }
  return rankOf(counts);
}

/**
 * 一次失败该跟用户说什么。
 *
 * `sandboxRemedy` 是宿主按平台给的那段话；**空串即宿主没给**，那时不编一句——
 * 编出来的多半是另一个平台的做法，而用户会照做。
 */
export function adviceOf(input: RunFailureInput, sandboxRemedy: string): FailureAdvice | undefined {
  const attribution = attributeRunFailure(input);
  if (attribution === undefined) {
    return undefined;
  }
  const remedy = failureRemedyOf(attribution);
  const platform =
    remedy.needsPlatformSandboxRemedy && sandboxRemedy.trim() !== '' ? [sandboxRemedy] : [];
  return {
    cause: attribution.cause,
    what: remedy.what,
    next: [...remedy.next, ...platform],
    ...(attribution.runErrorCode === undefined ? {} : { runErrorCode: attribution.runErrorCode }),
    ...(attribution.toolErrorCode === undefined
      ? {}
      : { toolErrorCode: attribution.toolErrorCode }),
    ...(attribution.interruptedBy === undefined
      ? {}
      : { interruptedBy: attribution.interruptedBy }),
  };
}

/**
 * 这一段里失败的工具码，**按发生顺序**。
 *
 * 顺序要紧：归因挑的是"第一个属于 never-ran 家族的"，取最后一条会指向一个与终止
 * 无关的原因，而那种错误看着毫无破绽（`attribution.ts` 的原话）。
 */
function toolErrorCodesOf(calls: readonly RunToolCall[]): readonly string[] {
  return calls
    .filter((call) => call.outcome === 'error' && call.code !== undefined)
    .map((call) => String(call.code));
}

export function runInspectViewOf(detail: RunDetail, sandboxRemedy = ''): RunInspectView {
  const ownTotal = sumOf(detail.ownTokens);
  const grandTotal = sumOf(detail.totalTokens);
  /*
   * **没收场就不给归因。** 硬给一个的话，一次还在跑的运行会在诊断页上显示成失败，
   * 而它下一秒可能就好好收场了。
   */
  const advice =
    detail.status === undefined
      ? undefined
      : adviceOf(
          {
            runId: detail.runId,
            status: detail.status,
            toolErrorCodes: toolErrorCodesOf(detail.toolCalls),
            ...(detail.errorCode === undefined ? {} : { errorCode: detail.errorCode }),
            ...(detail.interruptedBy === undefined ? {} : { interruptedBy: detail.interruptedBy }),
          },
          sandboxRemedy,
        );
  return {
    runId: detail.runId,
    ...(detail.model === undefined ? {} : { model: detail.model }),
    ...(detail.status === undefined ? {} : { status: detail.status }),
    turns: detail.turns,
    ...(detail.steps === undefined ? {} : { steps: detail.steps }),
    toolCalls: detail.toolCalls,
    toolRank: toolRankOf(detail.toolCalls),
    ...(ownTotal === undefined ? {} : { ownTotal }),
    ...(grandTotal === undefined ? {} : { grandTotal }),
    ...(ownTotal === undefined || grandTotal === undefined
      ? {}
      : { delegatedTotal: grandTotal - ownTotal }),
    childCount: detail.children.length,
    warnings: detail.warnings,
    ...(advice === undefined ? {} : { advice }),
  };
}
