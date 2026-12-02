import type { KeyboardEvent } from 'react';
import type { SummonRef } from '@topos/core/protocol';
import { Button, Input } from '../../../illustrated/controls.js';
import { Search as MagnifyingGlass, X } from '../../../icons.js';

import { toneOfName } from '../../../shared/lib/agent-identity.js';
import { cx } from '../../../shared/lib/cx.js';
import { AgentAvatar } from '../../../shared/ui/AgentAvatar.js';
import { EmptyState } from '../../../shared/ui/EmptyState.js';
import {
  cardAvatarOf,
  sameSummon,
  summonRefOfCard,
  summonBlurbOf,
  summonLinesOf,
  summonMatches,
  type SummonCard,
} from '../model/summon-catalog.js';
import { cardFaceOf } from './summon-face.js';
import styles from './summon.module.css';

/**
 * **召唤一位专家 / 专家团**的紧凑选择器：`+` 号里那两档与输入框下方那枚芯片的弹层
 * 都用它。
 *
 * ## 它只负责选择专家或成员组
 *
 * 插件扩展的选择行为由对应 surface 自己兑现；
 * **召唤是一次真的状态变更**——带不带那位专家决定这一轮装不装他的正文、进不进他
 * 那几份随包扩展，两样都在 `createAgent` 那一刻定死，一段文本改变不了它们。顺手把它做成
 * mention 的效果是「用户选了，界面上有个漂亮的芯片，而运行时一切照旧」，且不报错。
 * 因此这里的 `onPick` 交出去的是一个**引用**，由调用方发 `summon.select`。
 *
 * ## 一份清单只有一处
 *
 * 卡片、`/` 清单、`+` 菜单、芯片弹层四处读的是同一份 `SummonPort`。谁自己再存一份
 * 都会漂移，而漂移的表现是「芯片说带着甲，菜单里标的当前是乙」。
 */
export function SummonPicker(props: {
  cards: readonly SummonCard[];
  /** 当前带着的那位。**两栏可以同名**，因此比对的是 `kind` + `id` 两栏。 */
  summoned: SummonRef | null;
  query: string;
  /** 嵌在 `+` 菜单右侧那一档时贴边定位。 */
  nested?: boolean;
  onQuery: (query: string) => void;
  onPick: (ref: SummonRef) => void;
  /** 取消召唤。**不给即不摆那个钮**——摆了就是一个点了没反应的出口。 */
  onClear?: (() => void) | undefined;
  /** 看全部（去目录页）。不给即不摆。 */
  onBrowse?: (() => void) | undefined;
}) {
  const visible = props.cards.filter((card) => summonMatches(card, props.query));
  const carrying =
    props.summoned !== null && props.cards.some((card) => isCurrent(card, props.summoned));
  return (
    <div
      className={cx(styles.pickerPanel, props.nested === true && styles.pickerNested)}
      data-summon-menu="true"
      onKeyDown={props.nested === true ? moveCandidateFocus : undefined}
    >
      <Input
        className={styles.search ?? ''}
        prefix={<MagnifyingGlass size={14} />}
        value={props.query}
        data-summon-search="true"
        onChange={(event) => {
          props.onQuery(event.currentTarget.value);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
          }
        }}
      />
      {/*
       * **空的时候不替宿主讲一句「本机没有」。**
       *
       * 这里曾经写着「这台机器上还没有装得下的专家包。」，而它有两个毛病，第二个更
       * 要命：① 这一格同时是**搜索没命中**的落点，一句讲装机情况的话在那时是假的；
       * ② 它以宿主的口吻断言用户的机器缺东西，而界面根本没资格下这个结论——目录取
       * 失败、工作区没落位、能力块关着，屏幕上全都长这一个样。留一个空态图形，
       * 让用户自己看得出"这一格现在没有东西"，不额外解释为什么。
       */}
      {visible.length === 0 ? (
        <div data-summon-empty="true">
          <EmptyState
            compact
            title={props.query.trim() === '' ? '当前没有可选择项' : '没有匹配项'}
            description={
              props.query.trim() === ''
                ? '可选择的 Agent 或 Agent 小队会显示在这里。'
                : '请调整搜索词后重试。'
            }
          />
        </div>
      ) : (
        <div className={styles.list}>
          {visible.map((card) => (
            <SummonRow
              key={`${card.kind}:${card.id}`}
              card={card}
              current={isCurrent(card, props.summoned)}
              onPick={props.onPick}
            />
          ))}
        </div>
      )}
      {/*
       * **摆不出任何一个钮时，这一格整个不渲染。**
       *
       * 判据从"有没有给回调"换成"这一趟真会画出东西吗"：`onClear` 给了、但这会话
       * 还没带着任何一位时，下面两个分支会双双落空——留下的是一条孤零零的上边框
       * （`.footer` 的 `border-top`），看起来像列表下面多出一条没用的横线。
       */}
      {!(props.onClear !== undefined && carrying) && props.onBrowse === undefined ? null : (
        <div className={styles.footer}>
          {/*
           * **只在真带着一位时才摆「取消召唤」**：没带的时候它是一个点下去什么都不
           * 变的钮，而用户会以为自己刚刚取消了什么。
           */}
          {props.onClear === undefined || !carrying ? null : (
            <Button
              type="text"
              htmlType="button"
              data-summon-clear="true"
              icon={<X size={14} />}
              onClick={props.onClear}
            >
              取消召唤
            </Button>
          )}
          {props.onBrowse === undefined ? null : (
            <Button
              type="text"
              htmlType="button"
              data-summon-browse="true"
              onClick={props.onBrowse}
            >
              查看全部
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

function isCurrent(card: SummonCard, summoned: SummonRef | null): boolean {
  return sameSummon(summonRefOfCard(card), summoned);
}

function SummonRow(props: {
  card: SummonCard;
  current: boolean;
  onPick: (ref: SummonRef) => void;
}) {
  const { card } = props;
  /*
   * **头像今天没有**（D3 的文件服务推后了），落回既有那套「按名字哈希取色 + 图标」。
   * 色调按标识取（`toneOfName` 同名恒定、跨会话恒定）：色调是用来认人的，每次刷新
   * 换一个色等于没有。
   */
  const tone = toneOfName(card.id);
  return (
    <Button
      type="text"
      block
      className={cx(styles.row, props.current && styles.rowCurrent)}
      data-summon-id={card.id}
      data-summon-kind={card.kind}
      {...(props.current ? { 'data-summon-current': 'true' } : {})}
      onClick={() => {
        props.onPick(summonRefOfCard(card));
      }}
    >
      <span className={styles.avatar} data-tone={tone} aria-hidden>
        <AgentAvatar
          {...(cardAvatarOf(card) === undefined ? {} : { avatar: cardAvatarOf(card) })}
          icon={card.kind === 'group' ? 'users-round' : 'bot'}
          fallback={cardFaceOf(card)}
          size={15}
          fill
        />
      </span>
      <span className={styles.copy}>
        <span className={styles.name}>{card.displayName?.trim() || '未命名对象'}</span>
        <span className={styles.summary}>{subtitleOf(card)}</span>
      </span>
    </Button>
  );
}

/**
 * 副标题：**有职业就先摆职业**，再接那句介绍。
 *
 * 缺席的那一半不摆一个空的分隔号——那会让「这个包没写职业」看起来像一次渲染事故。
 * 职业与大字逐字相同时 `summonLinesOf` 已经把它判空（同一个词摆两遍读不出意思），
 * 这里因此不必再判一次。
 */
function subtitleOf(card: SummonCard): string {
  const { subtitle } = summonLinesOf(card);
  const blurb = summonBlurbOf(card);
  if (subtitle === '') {
    return blurb;
  }
  return blurb === '' ? subtitle : `${subtitle} · ${blurb}`;
}

/** 嵌入选择器的方向键只移动候选焦点，不触发选择或滚动外层页面。 */
function moveCandidateFocus(event: KeyboardEvent<HTMLDivElement>): void {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') {
    return;
  }
  const rows = Array.from(
    event.currentTarget.querySelectorAll<HTMLButtonElement>('[data-summon-id]'),
  );
  if (rows.length === 0) {
    return;
  }
  event.preventDefault();
  const current = rows.indexOf(
    event.currentTarget.ownerDocument.activeElement as HTMLButtonElement,
  );
  const direction = event.key === 'ArrowDown' ? 1 : -1;
  let next = Math.max(0, Math.min(rows.length - 1, current + direction));
  if (current < 0) {
    next = direction === 1 ? 0 : rows.length - 1;
  }
  const row = rows[next];
  row?.focus({ preventScroll: true });
  row?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
}
