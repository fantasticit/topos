/**
 * 子代理三类事件 → 转录里的子代理行。**从 `transcript-model.ts` 分出来**：那份文件
 * 又顶到了有效行上限，而子代理与成员（`transcript-member.ts`）本来就是对称的两块，
 * 一块在外一块在内只是历史。
 *
 * ## 归一键是子代理自己的标识
 *
 * 与成员那一支不同：子代理是**匿名的一次性上下文防火墙**，协议给了它一个 `id`，
 * 那就是这次执行的键；成员是团里的具名身份，键得靠「成员 + 工作项」拼出来。
 *
 * ## 三种帧各自只覆盖它说得出的字段
 *
 * 断线续传的消费者**可能先看到报告、后看到开始**（协议里三帧都带定位信息正是为了
 * 这件事），所以字段一律"新的有就用新的，没有就留旧的"。
 */
import { upsertNamed } from './transcript-rows.js';
import type { TranscriptState } from './transcript-model.js';

export function applySubagent(
  state: TranscriptState,
  seq: number,
  seen: ReadonlySet<string>,
  event: Record<string, unknown>,
  runId: string | undefined,
): TranscriptState {
  const rawId = typeof event.id === 'string' ? event.id : `sa-${seq}`;
  const id = `subagent-${rawId}`;
  const rows = [...state.rows];
  const existing = rows.find((row) => row.id === id);
  let preview = existing?.preview ?? '';
  let status = existing?.status;
  let name = existing?.name;
  let parentId = existing?.parentId;
  let locator = existing?.locator;
  if (typeof event.parentId === 'string') {
    parentId = event.parentId;
  }
  if (event.type === 'subagent.started') {
    name = typeof event.expert === 'string' ? event.expert : name;
    preview = typeof event.task === 'string' ? event.task : '';
    status = 'running';
  }
  if (event.type === 'subagent.status' && typeof event.status === 'string') {
    status = event.status;
  }
  if (event.type === 'subagent.report') {
    if (typeof event.status === 'string') {
      status = event.status;
    }
    if (typeof event.summary === 'string') {
      preview = event.summary;
    }
    if (typeof event.locator === 'string') {
      locator = event.locator;
    }
  }
  return {
    rows: upsertNamed(
      rows,
      {
        id,
        kind: 'subagent',
        seq,
        frozen: status !== undefined && status !== 'running',
        preview,
        ...(status === undefined ? {} : { status }),
        ...(name === undefined ? {} : { name }),
        ...(parentId === undefined ? {} : { parentId }),
        ...(locator === undefined ? {} : { locator }),
      },
      runId,
    ),
    lastSeq: seq,
    seen,
  };
}
