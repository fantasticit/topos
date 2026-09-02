/**
 * `@` 的候选面板。**两组，不是一组。**
 *
 * 上面一组是**用户放进工作区的文件**（`uploads/`，含他自己在文件管理器里丢进去的
 * 那些），下面一组是**这条会话产出的东西**。合成一组画的话，用户分不出哪些是自己
 * 给的、哪些是模型产的，而这两件事在他心里从来不是同一类。
 *
 * **「没有文件」与「读不出来」画成两样东西**：读不出来时摆的是提示条，不是空态——
 * 一片正常的空白会让一次失败看起来像"这里确实什么都没有"，而用户没有任何办法分辨。
 * 截断同理：列不全就说出口（`rules/user-facing-copy.md`）。
 */
import { useEffect, useRef } from 'react';
import { Button } from 'antd';
import { FileSearch, FileText, FolderOpen } from 'lucide-react';

import type { ComposerFile, ComposerFileOrigin } from './file-picker.js';
import type { WorkspaceFilesStatus } from './use-workspace-files.js';
import { revealInView } from './slash-picker.js';
import { cx } from './cx.js';
import styles from './slash-picker.module.css';

/** 工作区那一组此刻的处境。**不给即宿主没接这条能力**，那一组连同它的提示都不摆。 */
export interface WorkspaceFilesHint {
  readonly status: WorkspaceFilesStatus;
  readonly truncated: boolean;
  /**
   * 名字里带 `{`、`}` 或 `|`，因而引用不了、已经不摆在清单上的有几份
   * （判据与理由在 `workspace-files.ts` 的 `isReferenceableId`）。
   *
   * **必须说出口**：默默少几行，用户得到的又是那句「我明明放进去了」。
   */
  readonly unreferenceable: number;
}

type Notice = 'loading' | 'failed' | 'truncated' | 'unreferenceable';

const SECTIONS: readonly { readonly origin: ComposerFileOrigin; readonly label: string }[] = [
  { origin: 'workspace', label: '工作区文件' },
  { origin: 'session', label: '本会话产物' },
];

const NOTICE_TEXT: Readonly<Record<Notice, string>> = {
  loading: '正在读取工作区中的文件……',
  failed:
    '无法读取工作区中的文件。后台服务可能未响应，或该目录当前不可访问。' +
    '请稍后重试；若持续失败，请在「设置 → 诊断」中查看运行状态。',
  truncated:
    '工作区中的文件较多，此处仅列出最近修改的一部分。' +
    '若其中没有所需文件，请在文件管理器中整理工作区的 uploads 目录后重试。',
  unreferenceable:
    '部分文件因名称中包含 {、} 或 | 而无法在消息中引用，未列于此。' +
    '请在文件管理器中重命名这些文件后重试。',
};

/**
 * 此刻该说哪一句。**至多一句**：四条同时摆出来，用户要读四行才知道当下是哪一档。
 * 次序即优先级——读不出来最要紧，其次是「还在读」，然后是「没列全」，
 * 最后才是「有几份因名字引用不了」。
 */
function noticeOf(hint: WorkspaceFilesHint | undefined): Notice | undefined {
  if (hint === undefined) {
    return undefined;
  }
  if (hint.status === 'failed') {
    return 'failed';
  }
  if (hint.status === 'loading') {
    return 'loading';
  }
  if (hint.truncated) {
    return 'truncated';
  }
  return hint.unreferenceable > 0 ? 'unreferenceable' : undefined;
}

export function FilePicker(props: {
  files: readonly ComposerFile[];
  active: number;
  canUpload: boolean;
  workspaceFiles?: WorkspaceFilesHint | undefined;
  onHover: (index: number) => void;
  onPick: (file: ComposerFile) => void;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const panel = panelRef.current;
    const row = panel?.querySelector('[data-file-active="true"]');
    if (panel !== null && row instanceof HTMLElement) {
      revealInView(panel, row);
    }
  }, [props.active, props.files]);
  const notice = noticeOf(props.workspaceFiles);
  /*
   * **还在读、或者读不出来时不画空态。** 那两档下的空白不代表"这里没有文件"，
   * 而空态说的恰恰是那句话。
   */
  const blank = props.files.length === 0 && notice !== 'loading' && notice !== 'failed';

  return (
    <div ref={panelRef} className={styles.panel} data-at-menu="true" role="listbox">
      {notice === undefined ? null : (
        <div className={styles.notice} data-file-notice={notice}>
          {NOTICE_TEXT[notice]}
        </div>
      )}
      {SECTIONS.map((section) => (
        <FileSection
          key={section.origin}
          origin={section.origin}
          label={section.label}
          files={props.files}
          active={props.active}
          onHover={props.onHover}
          onPick={props.onPick}
        />
      ))}
      {blank ? <EmptyFiles canUpload={props.canUpload} /> : null}
    </div>
  );
}

/**
 * 一组候选。**索引取自整张表**，不是组内序号——键盘上下走的是同一条线，
 * 两套序号会让高亮落在别人那一行上。
 */
function FileSection(props: {
  origin: ComposerFileOrigin;
  label: string;
  files: readonly ComposerFile[];
  active: number;
  onHover: (index: number) => void;
  onPick: (file: ComposerFile) => void;
}) {
  const rows = props.files
    .map((file, index) => ({ file, index }))
    .filter((row) => row.file.origin === props.origin);
  if (rows.length === 0) {
    return null;
  }
  return (
    <div className={styles.section} data-file-section={props.origin}>
      <div className={styles.sectionLabel} aria-hidden="true">
        {props.label}
      </div>
      {rows.map(({ file, index }) => (
        <Button
          key={file.id}
          type="text"
          htmlType="button"
          block
          role="option"
          className={cx(styles.row, index === props.active && styles.rowActive)}
          aria-selected={index === props.active}
          data-file-id={file.id}
          data-file-origin={file.origin}
          {...(index === props.active ? { 'data-file-active': 'true' } : {})}
          icon={
            <span
              className={styles.icon}
              data-tone={props.origin === 'workspace' ? 'amber' : 'cyan'}
              aria-hidden="true"
            >
              {props.origin === 'workspace' ? <FolderOpen size={14} /> : <FileText size={14} />}
            </span>
          }
          onMouseEnter={() => props.onHover(index)}
          onClick={() => props.onPick(file)}
        >
          <span className={styles.title}>{file.name}</span>
          {file.id === file.name ? null : <span className={styles.summary}>{file.id}</span>}
        </Button>
      ))}
    </div>
  );
}

function EmptyFiles(props: { canUpload: boolean }) {
  return (
    <div className={styles.pickerEmpty} data-file-picker-empty="true">
      <span className={styles.emptyIcon} data-tone="slate" aria-hidden="true">
        <FileSearch size={16} />
      </span>
      <strong>没有匹配的文件</strong>
      <span>
        {props.canUpload
          ? '继续输入文件名，或使用回形针上传新文件；放入工作区 uploads 目录的文件也会出现在这里。'
          : '继续输入其他文件名，或切换到包含所需文件的工作区。'}
      </span>
    </div>
  );
}
