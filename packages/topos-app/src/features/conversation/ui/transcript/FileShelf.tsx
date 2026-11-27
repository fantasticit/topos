import { ChevronRight as CaretRight, Files } from '@topos/ui/icons.js';

import { isFileOverflowRow } from '@/features/conversation/model/transcript/transcript-files.js';
import { splitImageFiles } from '@/features/conversation/model/transcript/transcript-images.js';
import { ImageFileGrid } from '@/features/conversation/ui/transcript/ImageFileGrid.js';
import { InlineFilePreview } from '@/features/conversation/ui/transcript/InlineFilePreview.js';
import { FileIdentity } from '@/features/conversation/ui/transcript/FileIdentity.js';
import type { RetrievedPayload } from '@/features/file-preview/index.js';
import { quotedPageTitle, useFilePageTitle } from '@/shared/ui/FilePageTitleProvider.js';
import { type GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
import styles from '@/features/conversation/ui/transcript/app-transcript.module.css';

/**
 * 一件产物。**它是转录里的一行**，位置就是它的归属：产出它的那一轮。
 *
 * 此前产物不进转录——从文件页按会话查一遍再整批挂到最后一个助手块上，于是上一轮的
 * 文件永远显示在最新一轮。文件块一直随帧到达（命令行早就消费了），
 * 只有这一端没接。
 */
export function FileShelf(props: {
  rows: readonly GuiRow[];
  onOpenLibrary?: (() => void) | undefined;
  onOpenFile?: ((id: string) => void) | undefined;
  onRetrieve?: ((id: string) => Promise<RetrievedPayload | undefined>) | undefined;
  sidePreviewId?: string | undefined;
  onCloseSidePreview?: (() => void) | undefined;
}) {
  /*
   * **图片走图片那一档，其余一个字不改。**
   *
   * 分流的判断放在这一层，是因为它已经是"这一轮的产物"那一层；别处不必认识图片。
   * 图排在前面：用户要看的就是图，而文件行是次要的（`ux-image-in-transcript-v1`）。
   */
  const split = splitImageFiles(props.rows);
  return (
    <div className={styles.sessionFileShelf} data-session-file-shelf="true" aria-label="本轮产物">
      {split.images.length === 0 ? null : (
        <ImageFileGrid
          rows={split.images}
          onOpenFile={props.onOpenFile}
          onRetrieve={props.onRetrieve}
          sidePreviewId={props.sidePreviewId}
          onCloseSidePreview={props.onCloseSidePreview}
        />
      )}
      {/*
       * **附件另起一行**：图片网格与文件行此前挤在同一条会折行的横向流里，
       * 屏幕上读成「两张图旁边吊着一个文件」。它们不是同一类东西——图是要看的，
       * 文件行是入口——所以各占一行，由这一层的单列栈决定，不靠折行碰运气。
       *
       * 这一批**自己仍旧可以并排折行**：同一轮交付好几个文件时，一个一行会把
       * 模型说的话挤出屏幕（`artifact-overflow` 那条用例守的正是这件事）。
       */}
      {split.others.length === 0 ? null : (
        <div
          className={styles.sessionFileFiles ?? ''}
          data-session-file-files="true"
          data-session-file-files-layout="responsive-grid"
        >
          {split.others.map((row) => (
            <FileRow
              key={row.id}
              row={row}
              onOpenLibrary={props.onOpenLibrary}
              onOpenFile={props.onOpenFile}
              onRetrieve={props.onRetrieve}
              sidePreviewId={props.sidePreviewId}
              onCloseSidePreview={props.onCloseSidePreview}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export function FileRow(props: {
  row: GuiRow;
  onOpenLibrary?: (() => void) | undefined;
  onOpenFile?: ((id: string) => void) | undefined;
  /**
   * 取这件产物的内容。**给了就地展开，不给沿用老形态**（点一下把预览栏拉出来）。
   *
   * 命令行与还没接上取件口的宿主都会落到不给那一档，那时这一行仍是个能用的入口，
   * 而不是一张点开永远在加载的卡。
   */
  onRetrieve?: ((id: string) => Promise<RetrievedPayload | undefined>) | undefined;
  /** 右侧预览栏此刻摆的是哪一件，以及怎么关掉它——内嵌卡与那一栏互斥。 */
  sidePreviewId?: string | undefined;
  onCloseSidePreview?: (() => void) | undefined;
}) {
  if (isFileOverflowRow(props.row)) {
    return (
      <FileOverflowRow
        hidden={props.row.overflow ?? 0}
        {...(props.onOpenLibrary === undefined ? {} : { onOpenLibrary: props.onOpenLibrary })}
      />
    );
  }
  const bytes = props.row.bytes;
  const fileId = props.row.fileId ?? props.row.id;
  if (props.onRetrieve !== undefined) {
    return (
      <InlineFilePreview
        fileId={fileId}
        name={props.row.name ?? fileId}
        bytes={bytes}
        supersedes={props.row.supersedes}
        outdated={props.row.status === 'superseded'}
        onRetrieve={props.onRetrieve}
        onOpenSidePreview={props.onOpenFile}
        sidePreviewId={props.sidePreviewId}
        onCloseSidePreview={props.onCloseSidePreview}
      />
    );
  }
  return (
    <div
      role="button"
      tabIndex={0}
      className={styles.fileCard ?? ''}
      data-session-file-card={fileId}
      data-row="file"
      onClick={() => {
        if (props.onOpenFile !== undefined) {
          props.onOpenFile(fileId);
          return;
        }
        props.onOpenLibrary?.();
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' && event.key !== ' ') {
          return;
        }
        event.preventDefault();
        if (props.onOpenFile !== undefined) {
          props.onOpenFile(fileId);
          return;
        }
        props.onOpenLibrary?.();
      }}
    >
      <FileIdentity
        name={props.row.name ?? fileId}
        bytes={bytes}
        change={props.row.supersedes === undefined ? 'added' : 'modified'}
        outdated={props.row.status === 'superseded'}
      />
      <span className={styles.artifactActions} data-session-file-actions="true" aria-hidden="true">
        <CaretRight size={16} />
      </span>
    </div>
  );
}

/**
 * **没画出来的那些有一行交代。**
 *
 * 一轮的交付物列表有上限（`transcript-artifacts.ts` 的 `TURN_FILE_LIMIT`）。省略
 * 掉的那些**只是没画**——文件页里一条不少，所以这一行必须说得出还有多少份，并且点得
 * 进去。默默少几行是本仓明令禁止的形态（`control/rules/user-facing-copy.md`）。
 *
 * 沿用产物行自己那套样式与键盘行为：它在用户眼里就是这一列的最后一行，不是另一种东西。
 */
function FileOverflowRow(props: { hidden: number; onOpenLibrary?: (() => void) | undefined }) {
  const open = () => props.onOpenLibrary?.();
  const page = quotedPageTitle(useFilePageTitle());
  return (
    <div
      role="button"
      tabIndex={0}
      className={styles.fileCard ?? ''}
      data-row="artifact-overflow"
      data-session-file-overflow={String(props.hidden)}
      onClick={open}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' && event.key !== ' ') {
          return;
        }
        event.preventDefault();
        open();
      }}
    >
      <span className={styles.artifactIcon} aria-hidden="true">
        <Files />
      </span>
      <span className={styles.artifactName}>
        另有 {props.hidden} 份产物未在此展示{page === undefined ? '' : ` · 在${page}中查看`}
      </span>
    </div>
  );
}
