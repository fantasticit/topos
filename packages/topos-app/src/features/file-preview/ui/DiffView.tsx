import { memo } from 'react';
import { textDiff, type DiffLine, type TextDiff } from '@/features/file-preview/model/text-diff.js';
import styles from '@/features/file-preview/ui/text-diff.module.css';

/**
 * 逐行差异的呈现。**只画，不算**——算在 `text-diff.ts`，那是纯函数。
 *
 * 用户原话：「另外应该加个 diff 视图。」在此之前只有「改前 / 改后」两枚按钮来回切，
 * 等于让人在脑子里做 diff。
 */

const SIGNS: Record<DiffLine['kind'], string> = { added: '+', removed: '−', context: ' ' };

function signOf(line: DiffLine): string {
  return line.paired === true ? '~' : SIGNS[line.kind];
}

function DiffRow(props: { line: DiffLine }) {
  const { line } = props;
  return (
    <div
      className={styles.row}
      data-diff-line={line.kind}
      {...(line.paired === true ? { 'data-diff-paired': 'true' } : {})}
    >
      <span className={styles.gutter} aria-hidden="true">
        {line.before ?? ''}
      </span>
      <span className={styles.gutter} aria-hidden="true">
        {line.after ?? ''}
      </span>
      <span className={styles.sign} aria-hidden="true">
        {signOf(line)}
      </span>
      <span className={styles.text} data-selectable>
        {line.text === '' ? ' ' : line.text}
      </span>
    </div>
  );
}

/**
 * 算不出逐行差异的那几档**各自说清楚，并指出还能怎么看**。
 *
 * 二进制与图片没有"行"这个概念；超大文件的逐行差异会把渲染进程卡死
 * （`text-diff.ts` 的 `CELL_LIMIT`）。两档都退回「改前 / 改后」对照，
 * 那两个页签就在同一行上，用户抬眼就能点。
 */
function noticeOf(diff: TextDiff, textual: boolean, lines: number | undefined): string | undefined {
  if (!textual) {
    return '这类文件没有逐行差异可算。请用上面的「改前 / 改后」两档对照查看。';
  }
  if (diff.status === 'too-large') {
    return `这份文件有 ${String(lines ?? 0)} 行，超出逐行差异的计算上限，未生成差异。请用上面的「改前 / 改后」两档对照查看。`;
  }
  return diff.status === 'identical' ? '两个版本的内容完全一致，没有差异。' : undefined;
}

/** **`memo` 过**：逐行差异最坏要填 400 万格，而展开的文件卡随根组件每帧重渲。 */
export const DiffView = memo(function DiffView(props: {
  before: string;
  after: string;
  textual: boolean;
}) {
  const diff = props.textual
    ? textDiff(props.before, props.after)
    : { status: 'identical' as const };
  const notice = noticeOf(
    diff,
    props.textual,
    diff.status === 'too-large' ? diff.lines : undefined,
  );
  if (notice !== undefined) {
    return (
      <div className={styles.diff} data-diff-view="true" data-diff-status={diff.status}>
        <p className={styles.notice} data-diff-notice="true">
          {notice}
        </p>
      </div>
    );
  }
  if (diff.status !== 'ready') {
    return null;
  }
  return (
    <div
      className={styles.diff}
      data-diff-view="true"
      data-diff-status="ready"
      data-diff-added={String(diff.added)}
      data-diff-removed={String(diff.removed)}
      data-diff-changed={String(diff.changed)}
    >
      <p className={styles.summary}>
        <span className={styles.added}>新增 {diff.added} 行</span>
        <span className={styles.removed}>删除 {diff.removed} 行</span>
        <span className={styles.changed}>修改 {diff.changed} 行</span>
      </p>
      <div className={styles.body}>
        {diff.hunks.map((hunk, index) => (
          <div key={`${String(index)}:${hunk.lines[0]?.after ?? hunk.lines[0]?.before ?? 0}`}>
            {hunk.skipped === 0 ? null : (
              <span className={styles.skipped} data-diff-skipped={String(hunk.skipped)}>
                已折叠 {hunk.skipped} 行未变内容
              </span>
            )}
            {hunk.lines.map((line, at) => (
              <DiffRow
                key={`${String(at)}:${line.kind}:${String(line.before ?? line.after)}`}
                line={line}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
});
