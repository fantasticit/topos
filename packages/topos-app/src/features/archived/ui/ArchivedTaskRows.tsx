import { Button } from '@topos/ui/controls.js';
import { RotateCcw as ArrowCounterClockwise, Folder, Trash2 as Trash } from '@topos/ui/icons.js';

import {
  archivedTitleOf,
  groupArchivedByWorkspace,
  type ArchivedTaskRow,
} from '@/features/archived/model/index.js';
import styles from '@/features/archived/ui/archived-tasks.module.css';
import { mentionPlainText } from '@/shared/lib/mention.js';
import { MentionText } from '@/shared/ui/MentionText.js';

/**
 * 归档时刻与创建时刻各写一句，**答不出就不写那一句**。
 *
 * 不拿 0 顶上：那会把一条答不出时刻的记录钉在 1970 年，而它多半只是一份旧标记
 * （标记从前不记时刻，见宿主 `archived-sessions.ts`）。
 */
function metaOf(row: ArchivedTaskRow): string {
  const parts: string[] = [];
  if (row.archivedAt !== undefined) {
    parts.push(`归档于 ${dateTimeOf(row.archivedAt)}`);
  } else {
    parts.push('归档时间未知');
  }
  if (row.createdAt !== undefined) {
    parts.push(`创建于 ${dateOf(row.createdAt)}`);
  }
  return parts.join(' · ');
}

/*
 * 格式器建一次反复用：每一行要调两次，而设置浮层开着时整页随根组件每帧重渲——现建一个
 * 格式器要二十来微秒，一千条归档就是每帧四十毫秒。
 */
const DATE_TIME = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: 'long',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});
const DATE = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' });

function dateTimeOf(value: number): string {
  return DATE_TIME.format(new Date(value));
}

function dateOf(value: number): string {
  return DATE.format(new Date(value));
}

function ArchivedRow(props: {
  readonly row: ArchivedTaskRow;
  readonly busy: boolean;
  readonly compact: boolean;
  readonly onRestore: (row: ArchivedTaskRow) => void;
  readonly onRemove?: ((row: ArchivedTaskRow) => void) | undefined;
}) {
  const { row } = props;
  const shown = archivedTitleOf(row);
  /*
   * **标题里的引用画成芯片，与转录、输入区同一枚**（`MentionText` → `MentionChip`）。
   * 直接摆 `shown.text` 的下场是用户在这一页读到 `@agent{agent-a|示例助手}`
   * ——内部记法当名词抛给用户，`control/rules/user-facing-copy.md` 禁令一。
   *
   * 这一行是单行截断的（`.name` 那三条 `overflow` / `text-overflow` / `white-space`），
   * 芯片挤不下时由 `.name [data-mention-kind]` 那一格限宽、名字自己省略；**任何一档的
   * 退化形态都是"少几个字"，不是"露出原文"**。
   *
   * 只吃字符串的那几个口子（两枚按钮的 `aria-label`）走 `mentionPlainText`：
   * 读屏软件会把花括号一个字符一个字符念出来。
   */
  const spoken = mentionPlainText(shown.text);
  /*
   * **这一批行是等宿主答完才出现的**：`ArchivedTasksPane` 在 `loading` 为真时画的是
   * 骨架，`port.list()` 回来之后这些行才第一次进 DOM。样式与 `:nth-child` 错峰住在
   * `ui-material.css`，这里只标记。
   *
   * **搜索与行内动作都不会重放**：搜索只在本地滤 `page.tasks`，留下的行按 `sessionId`
   * 复用同一个节点；恢复 / 删除之后那次重取走的是 `silent` 那一档（不掀骨架），列表
   * 一直挂着。真正重放的只有两种情形——切换范围（中间隔着骨架，那是新的一批）和清空
   * 一次无匹配的搜索（列表确实是重新出现的）。
   */
  return (
    <div
      className={styles.row}
      data-enter="true"
      data-compact={String(props.compact)}
      data-testid={`archived-row-${row.sessionId}`}
    >
      <span className={styles.who}>
        <span className={styles.name} data-untitled={String(shown.untitled)}>
          <MentionText text={shown.text} />
        </span>
        {props.compact ? null : <span className={styles.meta}>{metaOf(row)}</span>}
      </span>
      <span className={styles.acts}>
        {/*
         * **删除是静默的图标钮，恢复才是有边框的那一枚。** 这一页上唯一拿走字节的动作
         * 不该长得比无损的那个更显眼；两枚的可读名字都带上任务标题，否则读屏软件听到的
         * 是一排一模一样的「永久删除」。
         */}
        {props.onRemove === undefined ? null : (
          <Button
            type="text"
            htmlType="button"
            className={styles.iconBtn ?? ''}
            aria-label={`永久删除任务：${spoken}`}
            disabled={props.busy}
            icon={<Trash size={14} />}
            onClick={() => {
              props.onRemove?.(row);
            }}
          />
        )}
        <Button
          htmlType="button"
          type={props.compact ? 'text' : 'default'}
          size={props.compact ? 'small' : 'middle'}
          data-archived-restore={row.sessionId}
          aria-label={`恢复任务：${spoken}`}
          disabled={props.busy}
          icon={props.compact ? undefined : <ArrowCounterClockwise size={14} />}
          onClick={() => {
            props.onRestore(row);
          }}
        >
          {props.compact ? '恢复任务' : '恢复'}
        </Button>
      </span>
    </div>
  );
}

/**
 * 列表本体。**只有跨工作区那一档才分组**：在一个工作区里看自己的归档任务时，
 * 每条上面顶一个"topos"的组头是纯噪音。
 */
export function ArchivedTaskRows(props: {
  readonly rows: readonly ArchivedTaskRow[];
  readonly grouped: boolean;
  readonly busyId: string | null;
  readonly nameOf: (workspaceId: string) => string;
  readonly onRestore: (row: ArchivedTaskRow) => void;
  /** 不给即不画删除钮（侧栏那一档，永久删除留在设置页里过确认）。 */
  readonly onRemove?: ((row: ArchivedTaskRow) => void) | undefined;
  /** 侧栏那一档：只留标题与「恢复」，不写时刻。 */
  readonly compact?: boolean | undefined;
}) {
  const compact = props.compact === true;
  const rowOf = (row: ArchivedTaskRow) => (
    <ArchivedRow
      key={row.sessionId}
      row={row}
      busy={props.busyId === row.sessionId}
      compact={compact}
      onRestore={props.onRestore}
      onRemove={props.onRemove}
    />
  );
  if (!props.grouped) {
    return (
      <div className={styles.rows} data-compact={String(compact)}>
        {props.rows.map(rowOf)}
      </div>
    );
  }
  return (
    <>
      {groupArchivedByWorkspace(props.rows).map((group) => (
        <section key={group.workspaceId} data-testid={`archived-group-${group.workspaceId}`}>
          <div className={styles.group}>
            <Folder size={14} aria-hidden />
            <b>{props.nameOf(group.workspaceId)}</b>
            <span className={styles.groupCount}>{group.rows.length} 个</span>
          </div>
          <div className={styles.rows}>{group.rows.map(rowOf)}</div>
        </section>
      ))}
    </>
  );
}
