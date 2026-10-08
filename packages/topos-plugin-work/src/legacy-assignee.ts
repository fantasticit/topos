/**
 * 改造前落盘的裸执行者（`subagent` / `member`）的**读取闸**（design §23.4 用户裁决）。
 *
 * 那两支执行者早已改走能力块信封（`{ kind: 'extension', extKind }`）；盘上再出现裸值，
 * 只可能是改造之前写下的旧记录。裁决是**不兼容**：读到即给出明确错误、不执行、不迁移。
 *
 *  - 不静默跳过：那会让一条项从清单里莫名消失；
 *  - 不当成「本来就没有执行体」放过去：`classify` 认不出它，它会永远停在待办；
 *  - 不迁移：这里只读不写，盘上的旧记录一个字节都不改。
 */
import { WorkError, type WorkAssignee, type WorkItem } from './types.js';

/** 改造前的两支硬编码执行者。只认这两个旧值，别的形状交给各自的校验。 */
const LEGACY_ASSIGNEE_KINDS: ReadonlySet<string> = new Set(['subagent', 'member']);

interface RecordLike {
  readonly op?: {
    readonly kind: string;
    readonly id?: string | undefined;
    readonly item?: WorkItem | undefined;
    readonly assignee?: WorkAssignee | undefined;
  };
  readonly carryOver?: WorkItem | undefined;
}

function legacyKindOf(assignee: unknown): string | undefined {
  if (typeof assignee !== 'object' || assignee === null) {
    return undefined;
  }
  const kind = (assignee as { readonly kind?: unknown }).kind;
  return typeof kind === 'string' && LEGACY_ASSIGNEE_KINDS.has(kind) ? kind : undefined;
}

function assigneesOf(record: RecordLike): readonly (readonly [string, unknown])[] {
  if (record.carryOver !== undefined) {
    return [[record.carryOver.id, record.carryOver.assignee]];
  }
  const op = record.op;
  if (op?.kind === 'create' && op.item !== undefined) {
    return [[op.item.id, op.item.assignee]];
  }
  return op?.assignee === undefined ? [] : [[op.id ?? '', op.assignee]];
}

/** 一条落盘记录里只要有一处裸执行者就报错；当前形状一律放行。 */
export function assertNoLegacyAssignee(record: RecordLike, stream: string, seq: number): void {
  for (const [id, assignee] of assigneesOf(record)) {
    const legacy = legacyKindOf(assignee);
    if (legacy !== undefined) {
      throw new WorkError(
        'legacy-assignee',
        `无法读取工作项 ${id}（流 ${stream} 第 ${String(seq)} 条记录）：它的执行者是旧版本的格式「${legacy}」，` +
          '当前版本不再支持，因此不会执行，也不会自动转换。' +
          '请删除这一项后按当前格式重新创建，或清理工作区 work 目录中的旧记录。',
      );
    }
  }
}
