/**
 * 失败清单的**聚合那一层**：把台账里没能好好收场的运行按「同一件事」并成一组。
 *
 * ## 为什么非有不可
 *
 * 此前一次失败一张卡片，而失败最常见的形态恰恰是**同一个原因连着炸几次**。屏幕上
 * 于是出现三张一字不差的卡片，每张都把整段归因与整串下一步抄一遍，三条占满整屏。
 * 代价有两笔：它淹没了别的失败类型，也让人以为出了三种不同的问题。用户要的是
 * 「这个码 · 3 次」加**一份**措辞，展开才看各次的标识与时刻。
 *
 * ## 为什么是纯函数而不是长在组件里
 *
 * 「哪两次算同一件事」是那种算错了照样绿的判断——把两个不同的错误码并进一组，
 * 屏幕上只是少了一张卡片，看起来毫无破绽。逻辑长在组件里就只能靠渲染整棵树来测，
 * 而那种用例答得出的只有"有几张卡片"。判据落在这里，变异检验才咬得住。
 *
 * ## 分组键：根因 + 运行错误码 + 是谁掐的
 *
 * 键要满足的不变量只有一条——**同一组里的每一次，摆在头上的那几行必须一模一样**。
 * 三项各有各的理由，缺一项就有一半信息被静默吞掉：
 *
 *  - **根因**（`cause`）决定 `what` 与整串下一步；
 *  - **运行错误码**：认不出的那两档会把原样收到的码接进措辞里，两个码并成一组等于
 *    用一句话解释两件事；而且屏幕上摆着的码只能是其中一个。
 *  - **是谁掐的**原样摆在归因里，两种掐法并成一组，另一句就静默消失了。
 *
 * 终态**不进键**：它是前两项的函数（`BY_STATUS` → 根因，`error` 那一档再看码），
 * 多一项冗余的键只会让"什么算同一件事"多一个说不清的来源。
 *
 * 键本身用 `JSON.stringify` 拼三元组，不用分隔符拼串：随手挑的分隔符一旦出现在
 * 「是谁掐的」那句中文里，两组就会静默并成一组。
 */
import type { RunStatus } from '@topos/core/protocol';

import type { RunRecord } from '@/features/diagnostics/model/run-ledger.js';
import { adviceOf, type FailureAdvice } from './run-inspect-view.js';

/** 同一件事的一组失败。 */
export interface FailureGroup {
  /** 分组键，同时用作 React key。 */
  readonly key: string;
  /** 摆在头上的终态。组内恒定（终态是分组键的函数），取自最近的那一次。 */
  readonly status: RunStatus;
  readonly errorCode?: string;
  readonly interruptedBy?: string;
  /**
   * 这一组该跟用户说什么。**整组只有一份**——一次一份正是要治的那个毛病。
   *
   * 缺席即归因认不出这一档（终态是 `ok` 才会发生，而清单本来就不收它）。
   */
  readonly advice?: FailureAdvice;
  /** 各次，**最近的在前**（台账给的顺序原样保留）。 */
  readonly runs: readonly RunRecord[];
  /**
   * 这一组最早 / 最近那一次的时刻。**一次都没带时刻时整个缺席**——
   * 拿"现在"顶上等于凭空造一个事实。
   */
  readonly firstAt?: number;
  readonly lastAt?: number;
  /**
   * 前后跨了多久。**至少两次带时刻才给**。
   *
   * 只有一次带时刻时给 0 是在断言"这几次挤在同一瞬间"，而事实是"另外几次的时刻
   * 没记下来"——「连着炸三次」与「三天里各炸一次」的处置完全不同（design D8 的
   * 同一条：缺失不许伪装成数值）。
   */
  readonly spanMs?: number;
}

function keyOf(run: RunRecord, advice: FailureAdvice | undefined): string {
  return JSON.stringify([advice?.cause ?? '', run.errorCode ?? '', run.interruptedBy ?? '']);
}

interface Bucket {
  readonly key: string;
  /** 这一组最近的那一次：摆在头上的几行都取自它。 */
  readonly head: RunRecord;
  readonly advice: FailureAdvice | undefined;
  readonly runs: RunRecord[];
}

function adviceFor(run: RunRecord, sandboxRemedy: string): FailureAdvice | undefined {
  return adviceOf(
    {
      runId: run.runId,
      status: run.status ?? 'error',
      ...(run.errorCode === undefined ? {} : { errorCode: run.errorCode }),
      ...(run.interruptedBy === undefined ? {} : { interruptedBy: run.interruptedBy }),
    },
    sandboxRemedy,
  );
}

/** 这一组里带了时刻的那几次。**没带的不补**——理由见 `spanMs`。 */
function timesOf(runs: readonly RunRecord[]): readonly number[] {
  return runs
    .map((run) => run.finishedAt)
    .filter((at): at is number => typeof at === 'number' && Number.isFinite(at));
}

function spanOf(times: readonly number[]): Pick<FailureGroup, 'firstAt' | 'lastAt' | 'spanMs'> {
  if (times.length === 0) {
    return {};
  }
  const firstAt = Math.min(...times);
  const lastAt = Math.max(...times);
  return { firstAt, lastAt, ...(times.length < 2 ? {} : { spanMs: lastAt - firstAt }) };
}

function groupOf(bucket: Bucket): FailureGroup {
  const head = bucket.head;
  return {
    key: bucket.key,
    status: head.status ?? 'error',
    ...(head.errorCode === undefined ? {} : { errorCode: head.errorCode }),
    ...(head.interruptedBy === undefined ? {} : { interruptedBy: head.interruptedBy }),
    ...(bucket.advice === undefined ? {} : { advice: bucket.advice }),
    runs: bucket.runs,
    ...spanOf(timesOf(bucket.runs)),
  };
}

/**
 * 把失败清单折成分组清单。
 *
 * `runs` 按**最近的在前**（`failedRunsOf` 就是这么给的）；组的顺序跟着"最近一次"
 * 走，也就是首次出现的顺序——按条数或按字典序排的话，昨天那一类会压在刚刚炸的
 * 那一类前面。
 *
 * `sandboxRemedy` 是宿主按平台给的那段话，原样传给归因。清单这一侧只有运行错误码，
 * 因此实际上到不了需要它的那一档（要工具码才细化得到 `sandbox-unavailable`），
 * 但**这条接缝要留着**：断在这里的话，将来清单一旦拿得到工具码就会静默少一句话。
 */
export function failureGroupsOf(
  runs: readonly RunRecord[],
  sandboxRemedy: string,
): readonly FailureGroup[] {
  const order: Bucket[] = [];
  const byKey = new Map<string, Bucket>();
  for (const run of runs) {
    const advice = adviceFor(run, sandboxRemedy);
    const key = keyOf(run, advice);
    const found = byKey.get(key);
    if (found === undefined) {
      const bucket: Bucket = { key, head: run, advice, runs: [run] };
      order.push(bucket);
      byKey.set(key, bucket);
    } else {
      found.runs.push(run);
    }
  }
  return order.map(groupOf);
}
