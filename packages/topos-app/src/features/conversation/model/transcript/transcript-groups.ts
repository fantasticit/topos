/**
 * 转录里**先把行归好堆**的那一层：连着的实时卡实例收成一组、刷屏的同码提示并成一条、
 * 挂得上工具行的请求认出来。
 *
 * 从 `AppTranscript.tsx` 分出来是行数逼出来的（那份文件贴着 500 行的上限），但这条线
 * 本来就该在：这里全是**纯函数**——输入是行、输出还是行，一个 JSX 都不产生。分开之后
 * 它们各自测得动，也不必为了改一条合并规则去翻一整份组件。
 */
import { type GuiRow } from './transcript-types.js';

/** 一行实时卡实例归哪一组：(owner, 界面, 组键)。不是实例、或没有组键即不成组。 */
function instanceGroupOf(row: GuiRow | undefined): string | undefined {
  const instance = row?.kind === 'view' ? row.viewInstance : undefined;
  if (instance === undefined || row?.pluginOwner === undefined) {
    return undefined;
  }
  return JSON.stringify([row.pluginOwner, instance.surface, instance.group ?? `\u0000${row.id}`]);
}

/**
 * 连着的、**同一 owner 同一界面同一组键**的实时卡实例收成一组（design §23.22），交给 owner 的那个
 * `transcript-card` 界面画一次。不同 owner 的实例哪怕组键相同也不进同一组——一组只推给一个
 * owner 的界面，别家的载荷不许混进来。没有组键的实例单独成组。
 */
export function groupInstances(
  rows: readonly (GuiRow | readonly GuiRow[])[],
): readonly (GuiRow | readonly GuiRow[])[] {
  const out: (GuiRow | readonly GuiRow[])[] = [];
  let lastGroup: string | undefined;
  for (const entry of rows) {
    const row = Array.isArray(entry) ? undefined : (entry as GuiRow);
    const group = instanceGroupOf(row);
    const last = out[out.length - 1];
    if (group === undefined || row === undefined) {
      lastGroup = undefined;
      out.push(entry);
      continue;
    }
    if (group === lastGroup && Array.isArray(last)) {
      (last as GuiRow[]).push(row);
    } else {
      out.push([row]);
    }
    lastGroup = group;
  }
  return out;
}

/** 这一组是不是实时卡实例组（`groupInstances` 收出来的那种）。 */
export function isInstanceGroup(rows: readonly GuiRow[]): boolean {
  return rows[0]?.kind === 'view' && rows[0].viewInstance !== undefined;
}

/** 一条提示给人看的正文。 */
function bodyOf(row: GuiRow): string {
  return row.text ?? row.preview ?? '';
}

/**
 * 这两条能不能并成一条。
 *
 * 同码是必要条件，但**不充分**：`error` 级的两条同码提示往往是两件不同的事
 * （同一个 code 配不同的正文），并掉之后只留最后一条，第一条的正文彻底消失，
 * 屏幕上没有任何痕迹说它发生过。
 *
 * 重试那种刷屏正相反：正文只差一个次数（第 1 次 / 第 2 次），逐条画出来两条就
 * 占满整屏。所以按级别分：`error` 要一字不差才合并，其余同码即合并。
 */
function mergeable(head: GuiRow, row: GuiRow): boolean {
  if (head.name !== row.name) {
    return false;
  }
  const grave = head.status === 'error' || row.status === 'error';
  return !grave || bodyOf(head) === bodyOf(row);
}

/**
 * 连着的**同码同正文**提示合并成一条，只留最后那一条 + 一个次数。
 *
 * 一次网络抖动会连发好几条 `MODEL_RETRY`（第 1 次、第 2 次、第 3 次……）。逐条画出来
 * 的话，两条就占满整屏，正文被挤没了——实测截图就是这个样子。重试的信息量是
 * "它在重试、试了几次"，不是"这里有三段几乎一样的话"。
 *
 * **只合并连着的**：中间隔了正文的两段属于两段对话，合起来会把时序抹平。
 * **留最后一条**：用户要知道它现在到哪一步了，不是它从哪一步开始的。
 */
export function mergeNotices(
  rows: readonly (GuiRow | readonly GuiRow[])[],
): readonly (GuiRow | readonly GuiRow[])[] {
  const out: (GuiRow | readonly GuiRow[])[] = [];
  let run: GuiRow[] = [];
  const flush = (): void => {
    if (run.length === 0) {
      return;
    }
    const last = run[run.length - 1] as GuiRow;
    out.push(run.length === 1 ? last : { ...last, repeats: run.length });
    run = [];
  };
  for (const entry of rows) {
    const row = Array.isArray(entry) ? undefined : (entry as GuiRow);
    if (row?.kind === 'notice' && row.name !== undefined) {
      const head = run[0] as GuiRow | undefined;
      if (head !== undefined && !mergeable(head, row)) {
        flush();
      }
      run.push(row);
      continue;
    }
    flush();
    out.push(entry);
  }
  flush();
  return out;
}

/**
 * 挂得上工具行的那些请求。
 *
 * **只有审批挂得上**：协议里 `InputRequest` 根本没有 `callId`（`protocol/requests.ts`），
 * 一次 `ask_user` 的提问按设计就是转录里独立的一行。
 *
 * 还要求那一行**真的在屏幕上**——`tool.started` 之后尚无输出的工具行会被
 * `surfaceRows` 滤掉，往一个不存在的宿主上挂，请求就整个消失了。
 */
export function nestedRequestIds(rows: readonly GuiRow[]): ReadonlySet<string> {
  const visibleCalls = new Set(
    rows
      .filter(
        (row): row is GuiRow & { callId: string } =>
          row.kind === 'tool' && row.callId !== undefined,
      )
      .map((row) => row.callId),
  );
  return new Set(
    rows
      .filter((row) => row.kind === 'request' && row.callId !== undefined)
      .filter((row) => visibleCalls.has(row.callId as string))
      .map((row) => row.id),
  );
}

/** 这一行带着 `run.finished` 的结算字段。 */
export function carriesSettlement(row: GuiRow): boolean {
  return row.durationMs !== undefined || row.runStatus !== undefined;
}

/**
 * 这一行**只是来带结算字段的**，本身没有话说。
 *
 * 顺利收场的 `run.finished` 就长这样：它被 `rowHasSurface` 留下承载结局与可选耗时，
 * 但正文是空的。放进正文区会画出一条只有图标、没有字的提示行。结局用于轮次状态，
 * 耗时由块尾那一格统一摆，这一行到此为止。
 */
export function isSettlementOnly(row: GuiRow): boolean {
  return carriesSettlement(row) && row.kind === 'notice' && bodyOf(row) === '';
}

/**
 * **这一块自己的那次运行已经收场了吗。**
 *
 * 实时那一路看行上的结算字段；结算行之后只允许同一次运行的迟到帧，出现别的运行的行
 * 说明这一块又接着跑了。回放那一路行上没有结算字段（`durationFields` 对回放返回空），
 * 结局由调用方从会话记账查回来传进 `historicalStatus`，同样要求整块只属于一次运行。
 */
export function turnRunClosed(
  rows: readonly GuiRow[],
  historicalStatus: string | undefined,
): boolean {
  let settlement = rows.length - 1;
  while (settlement >= 0 && !carriesSettlement(rows[settlement]!)) {
    settlement -= 1;
  }
  const runId = rows[Math.max(settlement, 0)]?.runId;
  if (settlement < 0 && historicalStatus === undefined) {
    return false;
  }
  for (let index = settlement + 1; index < rows.length; index += 1) {
    if (rows[index]!.runId !== runId) {
      return false;
    }
  }
  return true;
}
