import { Button } from 'antd';
import { useEffect } from 'react';

import { revealInView } from '@/features/launchpad/index.js';
import { type SlashPick, type SlashPickKind } from '@/features/launchpad/model/index.js';
import { expertIdentityOf, toneOfName, type AgentIdentity } from '@/shared/lib/agent-identity.js';
import { cx } from '@/shared/lib/cx.js';
import { useCeilingAwareHeight } from '@/shared/lib/menu-float.js';
import { AgentAvatar } from '@/shared/ui/AgentAvatar.js';
import { CandidateAvatar } from '@/features/mention-sources/ui/CandidateAvatar.js';
import type { CandidateImageRef } from '@/features/mention-sources/model/mention-sources.js';
import styles from '@/shared/ui/picker.module.css';

function pickIdentity(kind: SlashPickKind, id: string): AgentIdentity {
  /*
   * 命令走终端图标：这一列里只有它是"敲下去会执行"的一档，其余全是往正文里插一段
   * 引用或改这次运行的配法。
   */
  if (kind === 'command') {
    return { label: id, tone: toneOfName(id), icon: 'terminal' };
  }
  if (kind === 'summon-group') {
    return { label: id, tone: 'teal', icon: 'users-round' };
  }
  if (kind === 'expert') {
    // 色调取自内置专家自己那份身份，图标换成类别那一枚（见上）。
    return { ...expertIdentityOf(id), icon: 'bot' };
  }
  /*
   * **召唤得动的专家没有头像**（D3 那条文件服务推后了），落回按名字哈希取色。
   * 一个专家因为没有头像就整行不渲染，是把装饰当成了必需。
   */
  if (kind === 'summon-expert') {
    return { label: id, tone: toneOfName(id), icon: 'bot' };
  }
  return { label: id, tone: toneOfName(id), icon: 'puzzle' };
}

/**
 * 分区顺序**必须与 `slashPicks` 拼清单的顺序一致**：置前来源在固定分区之前；这里按 kind 分组渲染，而高亮
 * 下标来自那个拍平的数组，两边顺序一旦错开，上下键就会跳着走。
 */
const SECTIONS: readonly { kind: SlashPickKind; name: string }[] = [
  { kind: 'command', name: 'commands' },
  { kind: 'summon-expert', name: 'summon-experts' },
  { kind: 'summon-group', name: 'summon-groups' },
  { kind: 'expert', name: 'experts' },
];

function sectionsOf(
  items: readonly SlashPick[],
): readonly { kind: SlashPickKind; name: string; key: string }[] {
  const leading = new Map<string, string>();
  const trailing = new Map<string, string>();
  for (const item of items) {
    if (item.kind === 'extension' && item.sectionKey !== undefined) {
      (item.placement === 'leading' ? leading : trailing).set(
        item.sectionKey,
        item.section ?? '扩展',
      );
    }
  }
  const sections = (entries: Map<string, string>) =>
    [...entries].map(([key, name]) => ({ kind: 'extension' as const, key, name }));
  return [
    ...sections(leading),
    ...SECTIONS.map((section) => ({ ...section, key: section.name })),
    ...sections(trailing),
  ];
}

export function SlashPicker(props: {
  items: readonly SlashPick[];
  active: number;
  onHover: (index: number) => void;
  onPick: (item: SlashPick) => void;
  readImage?: ((ref: CandidateImageRef) => Promise<string | undefined>) | undefined;
  cachedImage?: ((ref: CandidateImageRef) => string | undefined) | undefined;
  invalidateImage?: ((ref: CandidateImageRef) => void) | undefined;
}) {
  /*
   * **面板向上开，所以高度由"上面还剩多少"决定**，不由一个写死的常数决定。理由整段
   * 写在 `menu-float.ts` 的 `ceilingAwareHeightOf` 上：窗口一矮，越界的那一截正是列表
   * 最先要读的那几行。量不到时不写 inline 值，交给样式表里的静态兜底。
   */
  const { ref: panelRef, maxHeight } = useCeilingAwareHeight<HTMLDivElement>();
  useEffect(() => {
    const panel = panelRef.current;
    const row = panel?.querySelector('[data-slash-active="true"]');
    if (panel !== null && row instanceof HTMLElement) {
      revealInView(panel, row);
    }
  }, [panelRef, props.active, props.items]);
  return (
    <div
      ref={panelRef}
      className={styles.panel}
      data-slash-menu="true"
      role="listbox"
      {...(maxHeight === undefined ? {} : { style: { maxHeight } })}
    >
      {sectionsOf(props.items).map((section) => {
        const rows = props.items
          .map((item, index) => ({ item, index }))
          .filter(
            (row) =>
              row.item.kind === section.kind &&
              (section.kind !== 'extension' || row.item.sectionKey === section.key),
          );
        if (rows.length === 0) {
          return null;
        }
        return (
          <div key={section.key} className={styles.section} data-slash-section={section.key}>
            {section.kind === 'extension' ? (
              <div className={styles.sectionLabel}>{section.name}</div>
            ) : null}
            {rows.map(({ item, index }) => (
              <SlashRow
                key={`${item.kind}:${item.id}`}
                item={item}
                index={index}
                active={index === props.active}
                onHover={props.onHover}
                onPick={props.onPick}
                readImage={props.readImage}
                cachedImage={props.cachedImage}
                invalidateImage={props.invalidateImage}
              />
            ))}
          </div>
        );
      })}
    </div>
  );
}

function SlashRow(props: {
  item: SlashPick;
  index: number;
  active: boolean;
  onHover: (index: number) => void;
  onPick: (item: SlashPick) => void;
  readImage?: ((ref: CandidateImageRef) => Promise<string | undefined>) | undefined;
  cachedImage?: ((ref: CandidateImageRef) => string | undefined) | undefined;
  invalidateImage?: ((ref: CandidateImageRef) => void) | undefined;
}) {
  const identity = pickIdentity(props.item.kind, props.item.id);
  return (
    <Button
      type="text"
      htmlType="button"
      block
      role="option"
      className={cx(styles.row, props.active && styles.rowActive)}
      aria-selected={props.active}
      data-asset-id={props.item.id}
      data-asset-kind={props.item.kind}
      {...(props.active ? { 'data-slash-active': 'true' } : {})}
      icon={
        props.item.kind === 'extension' ? (
          <CandidateAvatar
            id={props.item.id}
            label={props.item.title}
            image={props.item.image}
            tone={props.item.tone}
            readImage={props.readImage}
            cachedImage={props.cachedImage}
            invalidateImage={props.invalidateImage}
          />
        ) : (
          <span className={styles.icon} data-tone={identity.tone} aria-hidden="true">
            {/*
             * **有脸就画脸。** 两条来路各管一档，合不到一起：召唤那两档手里有整张卡、
             * 直接给引用；专家配置卡（`kind: 'expert'`）住在工作区的 `experts/*.json`
             * 里、不属于任何包，只能按名去查那张全局表。
             *
             * **按名查只对 `expert` 那一档开**，其它档使用自己的引用。
             */}
            <AgentAvatar
              {...(props.item.avatar === undefined ? {} : { avatar: props.item.avatar })}
              {...(props.item.kind === 'expert' ? { agent: props.item.id } : {})}
              icon={identity.icon}
              size={14}
              fill
            />
          </span>
        )
      }
      onMouseEnter={() => {
        props.onHover(props.index);
      }}
      onClick={() => {
        props.onPick(props.item);
      }}
    >
      <span className={styles.title}>{props.item.title}</span>
      {props.item.summary === '' ? null : (
        <span className={styles.summary}>{props.item.summary}</span>
      )}
    </Button>
  );
}
