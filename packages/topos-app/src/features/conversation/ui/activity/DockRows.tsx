import { Button } from 'antd';

import type {
  DockDepends,
  DockItem,
  GenericDockItem,
} from '@/features/conversation/model/activity/active-dock.js';
import type { LegacyDockItem } from '@/features/conversation/model/activity/active-dock-legacy.js';
import styles from '@/features/conversation/ui/activity/active-dock.module.css';
import { markToneOf } from '@/features/conversation/ui/transcript/PresentationItems.js';
import {
  assigneeToneOf,
  expertIdentityOf,
  noticeToneOf,
  processIdentityOf,
  taskToneOf,
  type AgentIconKey,
  type AgentTone,
} from '@/shared/lib/agent-identity.js';
import { mentionPlainText } from '@/shared/lib/mention.js';
import { assigneeLabelOf } from '@/shared/lib/process-names.js';
import { AgentAvatar } from '@/shared/ui/AgentAvatar.js';
import { MentionText } from '@/shared/ui/MentionText.js';

/**
 * 活动面板的一行（U7，design §23.9 S-APP-08a）。**四格的位置在各来源之间恒定**：身份章、
 * 标题（单行、过长以省略号收尾）、类别词（· 逐项进度）、状态徽章；说明行与定位失败挂在卡的
 * 下半部分。通用行的每一格都来自插件描述符，平台只决定版式与色调档位——徽章色调只由闭集
 * `status` 查表，插件不能给它上色。
 */
interface Identity {
  readonly tone: AgentTone;
  readonly icon: AgentIconKey;
  readonly agent?: string | undefined;
}

function genericIdentityOf(item: GenericDockItem): Identity {
  if (item.avatarSeed === undefined) {
    return { tone: item.tone, icon: item.icon };
  }
  // 身份章种子是不透明串：平台用现有身份算法从它算色调、图标与头像，不认 Agent 名。
  const identity = expertIdentityOf(item.avatarSeed);
  return { tone: identity.tone, icon: identity.icon, agent: item.avatarSeed };
}

function legacyIdentityOf(item: LegacyDockItem): Identity {
  const identity = processIdentityOf({ kind: item.kind, name: item.name, expert: item.expert });
  return { tone: identity.tone, icon: identity.icon, agent: item.expert };
}

export function dockIdentityOf(item: DockItem): Identity {
  return item.kind === 'activity' ? genericIdentityOf(item) : legacyIdentityOf(item);
}

function Avatar(props: { identity: Identity }) {
  return (
    <span className={styles.rowAvatar ?? ''} data-dock-row-avatar="" aria-hidden="true">
      <AgentAvatar
        {...(props.identity.agent === undefined ? {} : { agent: props.identity.agent })}
        icon={props.identity.icon}
        size={15}
        fill
      />
    </span>
  );
}

function Title(props: { title: string }) {
  return (
    <span
      className={styles.rowTitle ?? ''}
      data-dock-row-title=""
      title={mentionPlainText(props.title)}
    >
      <MentionText text={props.title} />
    </span>
  );
}

function StatusBadge(props: { tone: AgentTone; text: string; full: string }) {
  return (
    <span
      className={styles.rowStatus ?? ''}
      data-dock-row-status=""
      data-tone={props.tone}
      title={props.full}
    >
      {props.text}
    </span>
  );
}

/** 读屏名：「标题，类别，进度 n / m，状态」。 */
function spokenOf(item: GenericDockItem): string {
  return [
    mentionPlainText(item.title),
    item.kindLabel.full,
    ...item.tags.map((tag) => tag.label),
    item.progress === undefined
      ? undefined
      : `进度 ${String(item.progress.done)} / ${String(item.progress.total)}`,
    item.statusLabel?.full,
  ]
    .filter((part): part is string => part !== undefined)
    .join('，');
}

function GenericHead(props: { item: GenericDockItem; identity: Identity }) {
  const { item, identity } = props;
  // 认不出的状态但给了状态词：徽章落中性档、原样显示文字。
  const tone = item.status === undefined ? 'slate' : markToneOf(item.status);
  return (
    <>
      <Avatar identity={identity} />
      <span className={styles.rowText ?? ''}>
        <Title title={item.title} />
        <span className={styles.rowMeta ?? ''} data-dock-row-meta="">
          <span className={styles.rowKind ?? ''} data-dock-row-kind="" title={item.kindLabel.full}>
            {item.kindLabel.text}
            {item.progress === undefined ? null : (
              <span data-dock-row-progress="">
                {` · ${String(item.progress.done)}/${String(item.progress.total)}`}
              </span>
            )}
          </span>
          {item.tags
            // 与类别词说同一句话的那一枚省掉：同一张卡上不把同一件事说两遍。
            .filter((tag) => tag.label !== item.kindLabel.text)
            .map((tag, index) => (
              <span
                key={`${tag.label}-${String(index)}`}
                className={styles.rowBadge ?? ''}
                data-dock-row-badge=""
                data-tone={tag.tone}
              >
                {tag.label}
              </span>
            ))}
        </span>
      </span>
      {item.statusLabel === undefined ? null : (
        <StatusBadge tone={tone} text={item.statusLabel.text} full={item.statusLabel.full} />
      )}
    </>
  );
}

/**
 * 过渡期那两类（子代理、团队成员）的元信息：类别在左、执行者紧随其后，两格说同一句话时
 * 只留类别。C5 / C6 迁成描述符后删。
 */
function LegacyHead(props: { item: LegacyDockItem; identity: Identity }) {
  const { item, identity } = props;
  const assigneeLabel = assigneeLabelOf(item.assignee);
  const redundant = assigneeLabel === item.kindLabel;
  return (
    <>
      <Avatar identity={identity} />
      <span className={styles.rowText ?? ''}>
        <Title title={item.title} />
        <span className={styles.rowMeta ?? ''} data-dock-row-meta="">
          <span className={styles.rowKind ?? ''} data-dock-row-kind="">
            {item.kindLabel}
          </span>
          {assigneeLabel === undefined || redundant ? null : (
            <span
              className={styles.rowBadge ?? ''}
              data-dock-row-badge=""
              data-tone={item.assignee === undefined ? undefined : assigneeToneOf(item.assignee)}
            >
              {assigneeLabel}
            </span>
          )}
        </span>
      </span>
      {item.statusLabel === undefined ? null : (
        <StatusBadge
          tone={taskToneOf(item.status)}
          text={item.statusLabel}
          full={item.statusLabel}
        />
      )}
    </>
  );
}

function dependsTextOf(depends: DockDepends): string {
  const waiting = depends.waitingFor;
  if (depends.pending === 1) {
    return waiting === undefined
      ? '需先完成 1 项前置工作项'
      : `需先完成「${mentionPlainText(waiting)}」`;
  }
  const counted = `需先完成 ${String(depends.pending)} 项前置工作项`;
  return waiting === undefined ? counted : `${counted}，当前等待「${waiting}」`;
}

/** 说明行：通用行取描述符的 `detail`；过渡期两类仍从树上算依赖（形状归 C6）。 */
function DetailRow(props: { text: string; shape: 'link' | 'join'; depends?: DockDepends }) {
  return (
    <span
      className={styles.rowDepends ?? ''}
      data-dock-row-depends=""
      data-depends-shape={props.shape}
      {...(props.depends === undefined
        ? {}
        : {
            'data-depends-count': props.depends.count,
            'data-depends-pending': props.depends.pending,
          })}
      title={props.text}
    >
      <span className={styles.dependsMark ?? ''} aria-hidden="true" />
      <span className={styles.dependsText ?? ''}>{props.text}</span>
    </span>
  );
}

function detailOf(item: DockItem) {
  if (item.kind === 'activity') {
    return item.detail === undefined ? null : <DetailRow text={item.detail} shape="link" />;
  }
  const depends = item.depends;
  return depends === undefined ? null : (
    <DetailRow
      text={dependsTextOf(depends)}
      shape={depends.count > 1 ? 'join' : 'link'}
      depends={depends}
    />
  );
}

export function DockRow(props: {
  item: DockItem;
  missing: boolean;
  onNavigate: (rowId: string) => void;
  /** 挂上就记下高度（离开时从这里收起）。 */
  measure?: ((node: HTMLLIElement | null) => void) | undefined;
  /** 正在离开：离开前的高度。此时整行不可交互、不进读屏与 Tab 序列，也不再算面板的一行。 */
  leavingHeight?: number | undefined;
}) {
  const item = props.item;
  const identity = dockIdentityOf(item);
  const leaving = props.leavingHeight !== undefined;
  return (
    <li
      ref={props.measure}
      className={styles.card ?? ''}
      data-tone={identity.tone}
      {...(leaving
        ? {
            'data-dock-leaving': item.rowId,
            'aria-hidden': true,
            inert: true,
            style: { ['--dock-leave-height' as string]: `${String(props.leavingHeight)}px` },
          }
        : { 'data-dock-kind': item.kind })}
    >
      <Button
        type="text"
        className={styles.rowButton ?? ''}
        {...(leaving ? { tabIndex: -1 } : { 'data-dock-row': item.rowId })}
        data-tone={identity.tone}
        {...(item.kind === 'activity' ? { 'aria-label': spokenOf(item) } : {})}
        onClick={() => props.onNavigate(item.rowId)}
      >
        {item.kind === 'activity' ? (
          <GenericHead item={item} identity={identity} />
        ) : (
          <LegacyHead item={item} identity={identity} />
        )}
      </Button>
      {detailOf(item)}
      {props.missing ? (
        <span
          className={styles.rowMissing ?? ''}
          data-dock-row-missing=""
          data-tone={noticeToneOf('warn')}
        >
          该条目不在当前对话记录中，可能来自其他会话或已超出显示范围
        </span>
      ) : null}
    </li>
  );
}

/** 单个插件超出上限：在面板里说一句省了几项（不可点：对话记录就在左侧）。 */
export function DockOverflowNote(props: { title: string; count: number }) {
  return (
    <li className={styles.overflowNote ?? ''} data-dock-overflow="">
      「{props.title}」另有 {props.count} 项活动未显示，可在对话记录中查看。
    </li>
  );
}

/** 本次面板打开期间刚停用的插件：说一次，给出真实存在的去处。 */
export function DockDisabledNote(props: { title: string; onManage?: (() => void) | undefined }) {
  return (
    <div className={styles.disabledNote ?? ''} data-dock-disabled="">
      <span>「{props.title}」已停用，其活动不再显示。</span>
      {props.onManage === undefined ? null : (
        <Button type="link" size="small" onClick={props.onManage}>
          管理插件
        </Button>
      )}
    </div>
  );
}
