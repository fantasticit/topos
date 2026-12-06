/**
 * 本轮改动卡（U07 / C11 · E2 · E3）：一轮改过文件时挂在回复末尾。
 *
 * - 默认：标题、规模摘要、「撤销本轮改动」，文件行点开就地显示着色差异（复用 DiffView），
 *   同一时刻只开一行；
 * - 撤销先确认（默认焦点在确认按钮、Esc 取消），撤销中按钮 loading，撤销后变为「已撤销」
 *   与「重新应用」；
 * - 本轮之后又被改过的文件标「将跳过」，并在摘要下说出跳过几个；
 * - 无法完整记录或有并发改动时如实说明，**不摆撤销按钮**（不摆点了没反应的按钮）；
 * - 写不进文件时就地给出三段式失败与「重试」。
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ActionButton, EditorDialog } from '@topos/ui/v6.js';

import { DiffView } from '@/features/file-preview/index.js';
import {
  failedPathOf,
  lineStatsOf,
  revertible,
  totalStatsOf,
  type LineStats,
  type TurnChangeFile,
  type TurnChangeSummary,
  type TurnChangeView,
} from '@/features/conversation/model/turn-changes.js';
import {
  useTurnChanges,
  type TurnChangesPort,
} from '@/features/conversation/ui/transcript/turn-changes-context.js';
import styles from '@/features/conversation/ui/transcript/turn-changes-card.module.css';

type Move = 'revert' | 'reapply';

interface Failure {
  readonly move: Move;
  readonly path: string | undefined;
}

const KIND_TAGS: Partial<Record<TurnChangeFile['kind'], string>> = {
  created: '新建',
  deleted: '删除',
};

function Stats(props: { readonly stats: LineStats | undefined }) {
  if (props.stats === undefined) {
    return null;
  }
  return (
    <span className={styles.stats}>
      {props.stats.added > 0 ? (
        <span className={styles.added} data-stat="added">
          +{props.stats.added}
        </span>
      ) : null}
      {props.stats.removed > 0 ? (
        <span className={styles.removed} data-stat="removed">
          −{props.stats.removed}
        </span>
      ) : null}
    </span>
  );
}

function FileRow(props: {
  readonly file: TurnChangeFile;
  readonly stats: LineStats | undefined;
  readonly open: boolean;
  readonly onToggle: () => void;
}) {
  const { file } = props;
  const tag = KIND_TAGS[file.kind];
  return (
    <li className={styles.file} data-turn-change-file={file.path} data-file-kind={file.kind}>
      <button
        type="button"
        className={styles.fileRow}
        aria-expanded={props.open}
        onClick={props.onToggle}
      >
        <span className={styles.glyph} aria-hidden="true">
          {props.open ? '▾' : '▸'}
        </span>
        <span className={styles.path}>{file.path}</span>
        {tag === undefined ? null : <span className={styles.tag}>{tag}</span>}
        {file.skipped ? (
          <span className={styles.tag} data-file-skipped="true">
            将跳过
          </span>
        ) : null}
        <span className={styles.spacer} />
        <Stats stats={props.stats} />
      </button>
      {props.open ? (
        <div className={styles.diff} data-turn-change-diff="true">
          <DiffView before={file.before ?? ''} after={file.after ?? ''} textual={file.textual} />
        </div>
      ) : null}
    </li>
  );
}

const WHY_WRITE_FAILED = '文件可能被其他程序占用或没有写入权限。请关闭占用该文件的程序后重试。';

/**
 * 三段式失败：发生了什么（哪个文件写不进）· 为什么 · 重试。宿主没说出是哪个文件时
 * （例如重新应用、连接中断）只留「为什么」那一句作标题，不编一句清单外的话。
 */
function FailureNotice(props: { readonly failure: Failure; readonly onRetry: () => void }) {
  const { failure } = props;
  const title =
    failure.move === 'revert' && failure.path !== undefined
      ? `撤销未完成：${failure.path} 无法写入`
      : undefined;
  return (
    <div className={styles.failure} data-turn-change-failure={failure.move}>
      <div className={styles.failureTitle} role="alert">
        <span className={styles.failureGlyph} aria-hidden="true">
          !
        </span>
        <span>{title ?? WHY_WRITE_FAILED}</span>
      </div>
      {title === undefined ? null : <div className={styles.hint}>{WHY_WRITE_FAILED}</div>}
      <div>
        <ActionButton
          emphasis="primary"
          size="small"
          data-turn-change-retry="true"
          onClick={props.onRetry}
        >
          重试
        </ActionButton>
      </div>
    </div>
  );
}

/** 撤销 / 重新应用：同步闸门防同一帧连点，失败留下就地可重试的那一块。 */
function useMoves(port: TurnChangesPort, runId: string, onView: (view: TurnChangeView) => void) {
  const [busy, setBusy] = useState<Move | undefined>(undefined);
  const [failure, setFailure] = useState<Failure | undefined>(undefined);
  const inFlight = useRef(false);
  const start = useCallback(
    (move: Move) => {
      if (inFlight.current) {
        return;
      }
      inFlight.current = true;
      setBusy(move);
      setFailure(undefined);
      port
        .call(move, runId)
        .then(
          (view) => {
            onView(view);
            port.refresh();
          },
          (error: unknown) => setFailure({ move, path: failedPathOf(error) }),
        )
        .finally(() => {
          inFlight.current = false;
          setBusy(undefined);
        });
    },
    [port, runId, onView],
  );
  return { busy, failure, start };
}

function Header(props: { readonly children?: ReactNode; readonly action?: ReactNode }) {
  return (
    <div className={styles.header}>
      <span className={styles.title}>本轮改动</span>
      {props.children}
      <span className={styles.spacer} />
      {props.action}
    </div>
  );
}

function CardBody(props: { readonly port: TurnChangesPort; readonly summary: TurnChangeSummary }) {
  const { port, summary } = props;
  const runId = summary.runId;
  const [view, setView] = useState<TurnChangeView | undefined>(undefined);
  const [openPath, setOpenPath] = useState<string | undefined>(undefined);
  const [confirming, setConfirming] = useState(false);
  const { busy, failure, start } = useMoves(port, runId, setView);
  const canRevert = revertible(summary);
  useEffect(() => {
    if (summary.fileCount === 0) {
      return undefined;
    }
    let active = true;
    port.call('get', runId).then(
      (next) => active && setView(next),
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [port, runId, summary.fileCount, summary.state]);
  const files = useMemo(() => view?.files ?? [], [view]);
  const stats = useMemo(() => files.map(lineStatsOf), [files]);
  const total = totalStatsOf(stats);
  const skipped = files.filter((file) => file.skipped).length;
  const state = view?.state ?? summary.state;
  const failureBlock =
    failure === undefined ? null : (
      <FailureNotice failure={failure} onRetry={() => start(failure.move)} />
    );
  if (canRevert && state === 'reverted') {
    return (
      <>
        <Header
          action={
            <ActionButton
              size="small"
              loading={busy === 'reapply'}
              data-turn-change-reapply="true"
              onClick={() => start('reapply')}
            >
              重新应用
            </ActionButton>
          }
        >
          <span className={styles.meta} data-turn-change-state="reverted">
            <span aria-hidden="true">↺ </span>
            已撤销本轮改动
          </span>
        </Header>
        {failureBlock}
      </>
    );
  }
  return (
    <>
      <Header
        action={
          canRevert ? (
            <ActionButton
              size="small"
              loading={busy === 'revert'}
              data-turn-change-revert="true"
              onClick={() => setConfirming(true)}
            >
              撤销本轮改动
            </ActionButton>
          ) : null
        }
      >
        {view === undefined || files.length === 0 ? null : (
          <span className={styles.meta}>
            {files.length} 个文件 · +{total.added} −{total.removed}
          </span>
        )}
      </Header>
      {summary.concurrent ? (
        <p className={styles.hint} data-turn-change-note="concurrent">
          同一工作区的其他任务也在修改文件，本轮改动可能不完整。
        </p>
      ) : null}
      {canRevert ? null : (
        <p className={styles.hint} data-turn-change-note="incomplete">
          本轮改动无法完整记录，撤销不可用。
        </p>
      )}
      {canRevert && skipped > 0 ? (
        <p className={styles.hint} data-turn-change-note="skipped">
          {skipped} 个文件在本轮之后又有改动，撤销时将跳过这些文件。
        </p>
      ) : null}
      {failureBlock}
      {files.length === 0 ? null : (
        <ul className={styles.files}>
          {files.map((file, index) => (
            <FileRow
              key={file.path}
              file={file}
              stats={stats[index]}
              open={openPath === file.path}
              onToggle={() =>
                setOpenPath((current) => (current === file.path ? undefined : file.path))
              }
            />
          ))}
        </ul>
      )}
      <EditorDialog
        open={confirming}
        title={`撤销本轮对 ${String(files.length - skipped)} 个文件的改动？`}
        submitLabel="撤销本轮改动"
        onClose={() => setConfirming(false)}
        onSubmit={() => {
          start('revert');
          return Promise.resolve();
        }}
      >
        <p className={styles.confirm}>
          这些文件将恢复到本轮开始前的内容，对话记录不受影响。撤销后可以重新应用。
        </p>
      </EditorDialog>
    </>
  );
}

/** 这一轮有记录才摆卡；不在任务会话里（没有端口）一张都不摆。 */
export const TurnChangesCard = memo(function TurnChangesCard(props: { readonly runId: string }) {
  const port = useTurnChanges();
  const summary = port?.summaries.get(props.runId);
  if (port === undefined || summary === undefined) {
    return null;
  }
  return (
    <section
      className={styles.card}
      aria-label="本轮改动"
      data-turn-changes={props.runId}
      data-turn-change-revertible={String(revertible(summary))}
    >
      <CardBody port={port} summary={summary} />
    </section>
  );
});
