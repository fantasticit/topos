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
import { Button } from 'antd';
import { FileMagnifyingGlass, FileText, FolderOpen, Robot } from '@phosphor-icons/react';
import { useEffect } from 'react';

import { revealInView } from '@/features/launchpad/index.js';
import type { MentionCandidate, MentionSection } from '@/features/mention-sources/index.js';
import { AgentAvatar } from '@/shared/ui/AgentAvatar.js';
import styles from '@/shared/ui/picker.module.css';
import { AgentProductIcon, agentProductProviderOf } from '@topos/ui/shared/ui/AgentProductIcon.js';
import { cx } from '../../../shared/lib/cx.js';
import type { ComposerFile, ComposerFileOrigin } from '../../../shared/lib/file-picker.js';
import { useCeilingAwareHeight } from '../../../shared/lib/menu-float.js';
import type { WorkspaceFilesStatus } from '../application/use-workspace-files.js';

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
  /*
   * 下面这两句会**并排出现**（截断与「引用不了」是同一份清单上的两件独立事实）。因此
   * 各自的下一步必须是**不同的动作**：一条是把用不上的挪走，一条是给挡住的改名。两句
   * 都写成「去文件管理器整理一下再试」的话，并排摆着时用户读不出该做哪一件。
   */
  truncated:
    '工作区中的文件较多，此处按最近修改时间仅列出其中一部分，较早的文件未在其中。' +
    '如需引用更早的文件，请先将 uploads 目录中不再需要的文件移走。',
  unreferenceable:
    '另有文件因名称包含 {、} 或 | 而无法在消息中引用，未列于此。请将这些文件重命名后再试。',
};

/**
 * 此刻该说哪几句。
 *
 * **`loading` / `failed` 是状态，至多一句**：它们答的是「这份清单还算不算数」，两句同时
 * 摆只会让人读两行才知道当下是哪一档。
 *
 * **`truncated` 与 `unreferenceable` 是事实，可以同时成立，因此两句都摆。** 它们说的是
 * 同一份已经读到的清单上的两件不同的事：「还有更多没列出来」与「有几份因名字引用不了」。
 *
 * **这里从前让 `truncated` 压过 `unreferenceable`，那个优先级是错的**：`uploads/` 里
 * 超过 500 份文件的用户恰恰最可能在里面找不到东西，而他永远看不到「有几份因名字引用
 * 不了」——于是他会一直找一份根本不会出现在清单上的文件。两件事都得说。
 */
function noticesOf(hint: WorkspaceFilesHint | undefined): readonly Notice[] {
  if (hint === undefined) {
    return [];
  }
  if (hint.status === 'failed') {
    return ['failed'];
  }
  if (hint.status === 'loading') {
    return ['loading'];
  }
  return [
    ...(hint.truncated ? (['truncated'] as const) : []),
    ...(hint.unreferenceable > 0 ? (['unreferenceable'] as const) : []),
  ];
}

export function FilePicker(props: {
  /** 插件经通用 `@` 候选提供者贡献的各节（design §23.22），排在文件两节之前。 */
  mentions?: readonly MentionSection[];
  compact?: boolean;
  leading?: import('react').ReactNode;
  hideEmpty?: boolean;
  files: readonly ComposerFile[];
  active: number;
  canUpload: boolean;
  workspaceFiles?: WorkspaceFilesHint | undefined;
  onHover: (index: number) => void;
  onPickMention?: ((candidate: MentionCandidate) => void) | undefined;
  onPick: (file: ComposerFile) => void;
  /**
   * 列表底部常驻的说明行（例如 S-APP-17「提供 @ 选项的插件已停用」）。**不是候选**：方向键跳过它，
   * 里面的按钮可 Tab 到达；候选列表经 `aria-describedby` 指向它。
   */
  footer?: { readonly id: string; readonly node: import('react').ReactNode } | undefined;
}) {
  /*
   * **面板向上开，高度得让给"上面还剩多少"**（同 `SlashPicker`，理由整段写在
   * `menu-float.ts` 的 `ceilingAwareHeightOf` 上）。这一张更要紧：文件清单往往比命令
   * 清单长，越界的那一截正是最匹配的几条。
   */
  const { ref: panelRef, maxHeight } = useCeilingAwareHeight<HTMLDivElement>();
  useEffect(() => {
    const panel = panelRef.current;
    const row = panel?.querySelector('[data-picker-active="true"], [aria-selected="true"]');
    if (panel !== null && row instanceof HTMLElement) {
      revealInView(panel, row);
    }
  }, [panelRef, props.active, props.files, props.mentions]);
  const notices = noticesOf(props.workspaceFiles);
  /*
   * **还在读、或者读不出来时不画空态。** 那两档下的空白不代表"这里没有文件"，
   * 而空态说的恰恰是那句话。
   */
  const unsettled = notices.includes('loading') || notices.includes('failed');
  const mentions = props.onPickMention === undefined ? [] : (props.mentions ?? []);
  const mentionCount = mentions.reduce((sum, section) => sum + section.candidates.length, 0);
  const blank =
    props.files.length === 0 && mentionCount === 0 && !unsettled && props.hideEmpty !== true;

  return (
    <div
      ref={panelRef}
      className={styles.panel}
      data-at-menu="true"
      data-compact={props.compact === true ? 'true' : undefined}
      {...(maxHeight === undefined ? {} : { style: { maxHeight } })}
    >
      <div
        className={styles.options}
        role="listbox"
        {...(props.footer === undefined ? {} : { 'aria-describedby': props.footer.id })}
      >
        {props.leading}
        {notices.map((notice) => (
          <div key={notice} className={styles.notice} data-file-notice={notice}>
            {NOTICE_TEXT[notice]}
          </div>
        ))}
        {mentions.map((section, index) => (
          <MentionRows
            key={`${section.owner}\u0000${section.source}`}
            section={section}
            offset={offsetOf(mentions, index)}
            active={props.active}
            onHover={props.onHover}
            onPick={props.onPickMention ?? (() => undefined)}
          />
        ))}
        {SECTIONS.map((section) => (
          <FileSection
            key={section.origin}
            origin={section.origin}
            label={section.label}
            files={props.files}
            offset={mentionCount}
            active={props.active}
            onHover={props.onHover}
            onPick={props.onPick}
          />
        ))}
        {blank ? <EmptyFiles canUpload={props.canUpload} /> : null}
      </div>
      {props.footer?.node}
    </div>
  );
}

/** 第 `index` 节之前一共有几条候选：键盘上下走的是整张表的同一条线。 */
function offsetOf(sections: readonly MentionSection[], index: number): number {
  return sections.slice(0, index).reduce((sum, section) => sum + section.candidates.length, 0);
}

function candidateFace(candidate: MentionCandidate) {
  const provider =
    candidate.product === undefined ? undefined : agentProductProviderOf(candidate.product);
  return provider === undefined ? <Robot /> : <AgentProductIcon provider={provider} />;
}

/**
 * 插件贡献的一节 Agent 候选。节标题、行尾说明都是来源原样给的；头像先取来源给的图，取不到按
 * 身份种子走现有身份算法，再兜底到产品图标。
 */
function MentionRows(props: {
  section: MentionSection;
  offset: number;
  active: number;
  onHover: (index: number) => void;
  onPick: (candidate: MentionCandidate) => void;
}) {
  return (
    <div
      className={styles.section}
      data-mention-section={props.section.source}
      data-mention-owner={props.section.owner}
    >
      <div className={styles.sectionLabel}>{props.section.title}</div>
      {props.section.candidates.map((candidate, position) => {
        const index = position + props.offset;
        return (
          <Button
            key={candidate.id}
            type="text"
            htmlType="button"
            block
            role="option"
            className={cx(styles.row, index === props.active && styles.rowActive)}
            aria-selected={index === props.active}
            data-mention-id={candidate.id}
            data-mention-label={candidate.label}
            {...(index === props.active ? { 'data-picker-active': 'true' } : {})}
            icon={
              <span className={styles.icon} data-tone="violet" aria-hidden="true">
                <AgentAvatar
                  avatar={candidate.avatar}
                  agent={candidate.seed ?? candidate.id}
                  icon="bot"
                  fallback={candidateFace(candidate)}
                  fill
                />
              </span>
            }
            onMouseEnter={() => props.onHover(index)}
            onClick={() => props.onPick(candidate)}
          >
            <span className={styles.title}>{candidate.label}</span>
            {candidate.detail === undefined ? null : (
              <span className={styles.summary}>{candidate.detail}</span>
            )}
          </Button>
        );
      })}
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
  offset: number;
  active: number;
  onHover: (index: number) => void;
  onPick: (file: ComposerFile) => void;
}) {
  const rows = props.files
    .map((file, index) => ({ file, index: index + props.offset }))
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
          {...(index === props.active
            ? { 'data-file-active': 'true', 'data-picker-active': 'true' }
            : {})}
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
        <FileMagnifyingGlass size={16} />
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
