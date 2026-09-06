import { Button } from 'antd';
import { useEffect } from 'react';

import { revealInView } from '@/features/skill-catalog/index.js';
import { type SlashPick, type SlashPickKind } from '@/features/skill-catalog/model/index.js';
import { expertIdentityOf, toneOfName, type AgentIdentity } from '@/shared/lib/agent-identity.js';
import { cx } from '@/shared/lib/cx.js';
import { useCeilingAwareHeight } from '@/shared/lib/menu-float.js';
import { AgentAvatar } from '@/shared/ui/AgentAvatar.js';
import styles from '@/shared/ui/picker.module.css';

/**
 * 这一行**是哪一类**。
 *
 * ## 图标按类固定，不按个体
 *
 * 三类各一枚，且每一枚都与转录里同一件事的图标一致（`agent-identity.ts` 的
 * `TOOL_IDENTITY`）：技能一枚拼图（`Skill`）、专家一枚 `bot`（`expert_create`）、
 * 专家团一枚 `users-round`（`team_start`）。用户在这一列要回答的第一个问题是
 * 「这是技能、专家，还是一个团队」——那三档选中之后发生的事完全不同（插一段引用 /
 * 召来一位专家 / 换掉这一轮的团章）。
 *
 * **这一条推翻了原来的做法**：专家此前走 `expertIdentityOf`，每位一个角色图标
 * （调研员的望远镜、开发工程师的锤子）。那让"个体"一眼可辨、却让"类别"读不出来——
 * 一列里五个各不相同的图标，用户分不出它们是同一类东西。角色图标在转录里仍然照旧
 * （那里要认的正是"派出去的是哪一位"），只有这份清单换成了类别索引。
 *
 * ## 色调仍然按个体
 *
 * 内置专家各自的色（`expertIdentityOf`）、其余按名字哈希（`toneOfName` 同名恒定）。
 * 图标担类别、色调担个体，两级索引都在。固定一个色会让整段清单糊成一片。
 *
 * 团队两档固定 `teal`，与转录里的 `team_start` 同色：「带上这个团队」与「那一行召集」
 * 是同一件事的两个面，两处不同色，色调就从索引退化成噪音。
 */
function pickIdentity(kind: SlashPickKind, id: string): AgentIdentity {
  /*
   * 命令走终端图标：这一列里只有它是"敲下去会执行"的一档，其余全是往正文里插一段
   * 引用或改这次运行的配法。
   */
  if (kind === 'command') {
    return { label: id, tone: toneOfName(id), icon: 'terminal' };
  }
  if (kind === 'team' || kind === 'summon-team') {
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
 * 分区顺序**必须与 `slashPicks` 拼清单的顺序一致**：这里按 kind 分组渲染，而高亮
 * 下标来自那个拍平的数组，两边顺序一旦错开，上下键就会跳着走。
 */
const SECTIONS: readonly { kind: SlashPickKind; name: string }[] = [
  { kind: 'command', name: 'commands' },
  { kind: 'skill', name: 'skills' },
  { kind: 'summon-expert', name: 'summon-experts' },
  { kind: 'summon-team', name: 'summon-teams' },
  { kind: 'expert', name: 'experts' },
  { kind: 'team', name: 'teams' },
];

export function SlashPicker(props: {
  items: readonly SlashPick[];
  active: number;
  onHover: (index: number) => void;
  onPick: (item: SlashPick) => void;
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
      {SECTIONS.map((section) => {
        const rows = props.items
          .map((item, index) => ({ item, index }))
          .filter((row) => row.item.kind === section.kind);
        if (rows.length === 0) {
          return null;
        }
        return (
          <div key={section.kind} className={styles.section} data-slash-section={section.name}>
            {rows.map(({ item, index }) => (
              <SlashRow
                key={`${item.kind}:${item.id}`}
                item={item}
                index={index}
                active={index === props.active}
                onHover={props.onHover}
                onPick={props.onPick}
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
        <span className={styles.icon} data-tone={identity.tone} aria-hidden="true">
          {/*
           * **有脸就画脸。** 两条来路各管一档，合不到一起：召唤那两档手里有整张卡、
           * 直接给引用；专家配置卡（`kind: 'expert'`）住在工作区的 `experts/*.json`
           * 里、不属于任何包，只能按名去查那张全局表。
           *
           * **按名查只对 `expert` 那一档开**：技能名与专家名是两个命名空间，
           * 对所有档开的话，一个与专家撞名的技能会在自己那一行上画出那位专家的脸。
           */}
          <AgentAvatar
            {...(props.item.avatar === undefined ? {} : { avatar: props.item.avatar })}
            {...(props.item.kind === 'expert' ? { agent: props.item.id } : {})}
            icon={identity.icon}
            size={14}
            fill
          />
        </span>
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
