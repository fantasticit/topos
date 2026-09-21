import type { SummonRef } from '@topos/core/protocol';
import { Button, Card } from 'antd';
import { PencilSimple } from '@phosphor-icons/react';
import { useMemo, useState } from 'react';

import { toneOfName } from '../../../shared/lib/agent-identity.js';
import { BRAND_NAME } from '../../../shared/lib/brand.js';
import { cx } from '../../../shared/lib/cx.js';
import { AgentAvatar } from '../../../shared/ui/AgentAvatar.js';
import { EmptyState } from '../../../shared/ui/EmptyState.js';
import { RemoveControl } from '../../../shared/ui/RemoveControl.js';
import {
  UNCATEGORIZED,
  cardAvatarOf,
  cardsInCategory,
  categoriesOf,
  summonBlurbOf,
  summonLinesOf,
  summonMatches,
  summonTagsOf,
  type SummonCard,
} from '../model/summon-catalog.js';
import { cardFaceOf } from '@topos/ui/features/skill-catalog/ui/summon-face.js';
import { SummonDetail, type SummonDetailActions } from './SummonDetail.js';
import styles from './summon.module.css';

/** 「全部」那一档。**它不是一个分类**，因此不能与真分类共用一个键空间。 */
const ALL = '';

/**
 * **召唤目录页**（D5）：分类页签 + 卡片网格 + 详情弹窗。
 *
 * ## 分类从数据派生，不许在这里写死一张表
 *
 * D5 原话：写死的表在第 15 个分类出现时**不会报错**，只会把它归到「全部」里——
 * 一个第三方包写了新分类，用户看到的是它"没有分类"，而没有任何一处说得出为什么。
 * 因此这里只有 `categoriesOf(cards)`，一档都不硬编码；没有分类的落一个兜底档，而
 * **兜底档只在真有无分类的卡时出现**（`summon-catalog.ts`）。
 *
 * 一个分类都没有时整排不画：一排只有「全部」的页签是噪音。
 *
 * ## 头像位
 *
 * 今天没有头像（D3 的文件服务推后了），落回「按名字哈希取色 + 图标」。
 * **一个专家因为没有头像就整张卡不渲染，是把装饰当成了必需。**
 */
export function SummonCatalogPane(props: {
  cards: readonly SummonCard[];
  /** 页签栏那个搜索框里的针。目录页与技能页共用同一个框。 */
  query: string;
  /**
   * 召唤他：**新建一个任务并带上开场白**（第二个入参）。**不给即详情弹窗里那条通栏
   * 与「试试这样问我」都不摆**——两处点下去是同一件事。
   */
  onSummon?: ((ref: SummonRef, prompt: string) => void) | undefined;
  onRemove?: ((ref: SummonRef) => Promise<boolean | void>) | undefined;
  /**
   * 这张卡能不能在调用方那儿改，**以及点了之后做什么——判据与动作是同一格**
   * （`@topos/ui` 的 `TeamCatalogSlotProps.editActionOf`，那儿写着为什么不拆成两格）。
   * **给不出即那张卡上不摆编辑入口。**
   */
  editActionOf?: ((card: SummonCard) => (() => void) | undefined) | undefined;
  /**
   * 这张卡在**详情弹窗里**摆哪些管理动作（改、删）。**给不出即那张卡的详情里
   * 一枚管理钮都不摆。**
   *
   * 与 `editActionOf` 是两个落点，不是两种写法：那一枚画在卡面上（小队那一档的
   * 裁决，`topos-agent-squad-ux` D2），这一组收在详情里（Agent 那一档的裁决，
   * `topos-agent-modal-builders` D2）。**同一张卡不会两处都摆**——两档各填各的那一格。
   */
  detailActionsOf?: ((card: SummonCard) => SummonDetailActions | undefined) | undefined;
  /**
   * 一张卡都没有时那句空态说什么。**缺省那一份说的是 Agent**，而这份目录也摆 Agent
   * 小队——两档共用一份实现，空态却只能说一档的事，另一档的用户读完不知道下一步该做
   * 什么（他要的是「组建一支」，不是「安装 Agent 包」）。
   */
  emptyTitle?: string | undefined;
  emptyDescription?: string | undefined;
}) {
  const [category, setCategory] = useState<string>(ALL);
  const [openId, setOpenId] = useState<string | null>(null);
  // 分类与筛选按输入记住：目录页随根组件每帧重渲，而卡片可能上百张。
  const categories = useMemo(() => categoriesOf(props.cards), [props.cards]);
  /*
   * **选中的那一档消失了就退回「全部」**，不是留在一个空网格上：目录会随装了什么包
   * 而变，而"我明明选了设计那一档，现在一张卡都没有"读不出是筛没了还是包没了。
   */
  const active = categories.some((one) => one.id === category) ? category : ALL;
  const visible = useMemo(() => {
    const scoped = active === ALL ? props.cards : cardsInCategory(props.cards, active);
    return scoped.filter((one) => summonMatches(one, props.query));
  }, [active, props.cards, props.query]);
  const open = visible.find((one) => one.id === openId);
  return (
    <div className={styles.catalog}>
      {tellsSomething(categories) ? (
        <div className={styles.categoryBar} data-summon-categories={String(categories.length)}>
          <CategoryChip id={ALL} label="全部" active={active === ALL} onPick={setCategory} />
          {categories.map((one) => (
            <CategoryChip
              key={one.id}
              id={one.id}
              label={`${one.id} ${one.count}`}
              active={active === one.id}
              onPick={setCategory}
            />
          ))}
        </div>
      ) : null}
      {visible.length === 0 ? (
        <div data-summon-empty="true">
          <EmptyState
            title={
              props.query.trim() === ''
                ? (props.emptyTitle ?? '还没有可用的 Agent')
                : '没有匹配的 Agent'
            }
            description={
              props.query.trim() === ''
                ? (props.emptyDescription ??
                  '安装 Agent 包后，可在这里查看 Agent 与 Agent 小队的能力说明。')
                : '请调整搜索词，或切换到其他分类后重试。'
            }
          />
        </div>
      ) : (
        <div className={styles.grid}>
          {visible.map((card) => (
            <SummonCardTile
              key={card.id}
              card={card}
              onOpen={() => {
                setOpenId(card.id);
              }}
              {...(props.onRemove === undefined ? {} : { onRemove: props.onRemove })}
              {...(props.editActionOf?.(card) === undefined
                ? {}
                : { onEdit: props.editActionOf(card) as () => void })}
            />
          ))}
        </div>
      )}
      {open === undefined ? null : (
        <SummonDetail
          card={open}
          onClose={() => {
            setOpenId(null);
          }}
          {...(props.detailActionsOf?.(open) === undefined
            ? {}
            : { actions: props.detailActionsOf(open) as SummonDetailActions })}
          {...(props.onSummon === undefined ? {} : { onSummon: props.onSummon })}
        />
      )}
    </div>
  );
}

/**
 * 这一排分类值不值得画。
 *
 * **只有一个兜底档时不画**：那一档与「全部」装的是同一批卡，两个按钮分不出任何东西
 * ——一排点了什么都不会变的按钮，比没有这一排更难读。一个真分类都没有的情况恰恰是
 * 常态：宿主那侧 `category` 缺席即缺席，而 15 份内置包里写了分类的是少数。
 */
function tellsSomething(categories: readonly { id: string }[]): boolean {
  if (categories.length === 0) {
    return false;
  }
  return !(categories.length === 1 && categories[0]?.id === UNCATEGORIZED);
}

function CategoryChip(props: {
  id: string;
  label: string;
  active: boolean;
  onPick: (id: string) => void;
}) {
  return (
    <Button
      type="text"
      htmlType="button"
      className={cx(styles.categoryChip, props.active && styles.categoryChipOn)}
      data-summon-category={props.id}
      aria-pressed={props.active}
      onClick={() => {
        props.onPick(props.id);
      }}
    >
      {props.label}
    </Button>
  );
}

/**
 * 一张卡：头像位 / 人名（大字）/ 职业（小字）/ 一句话（两行截断）/ 三个 tag。
 *
 * **小字缺席时那一行整个不摆**——空串就不画。空不空由 `summonLinesOf` 一处判定，
 * 包括「小字与大字逐字相同」那一种：那一种此前会在卡上印出两行同样的字。
 */
function SummonCardTile(props: {
  card: SummonCard;
  onOpen: () => void;
  onRemove?: ((ref: SummonRef) => Promise<boolean | void>) | undefined;
  /** 改这一张。**不给即不摆那一枚**——编辑不动的东西摆一枚笔，点下去必然落空。 */
  onEdit?: (() => void) | undefined;
}) {
  const { card } = props;
  const tone = toneOfName(card.id);
  const lines = summonLinesOf(card);
  const blurb = summonBlurbOf(card);
  const tags = summonTagsOf(card);
  return (
    /*
     * **能点就得能用键盘点。**
     *
     * `Card` 渲染出来是个 `<div>`：挂上 `onClick` 之后鼠标能用，而 Tab 停不下来、
     * 回车没反应、读屏也不会说它可点——一整页卡片对只用键盘的人等于不存在。
     *
     * 不改成 `<button>` 包一层：那会把卡片里的排版塞进按钮的默认盒模型里，而
     * antd 的 `Card` 自己带着边框、圆角、内边距那一套。给它补上按钮的三样语义
     * （角色、可聚焦、回车/空格触发）代价最小，视觉一个像素不动。
     */
    <Card
      className={styles.card ?? ''}
      data-summon-card={card.id}
      data-summon-kind={card.kind}
      data-summon-source={card.source}
      role="button"
      tabIndex={0}
      onClick={props.onOpen}
      onKeyDown={(event) => {
        // 回车与空格是原生按钮的两个触发键，两个都收。空格还要拦掉滚动。
        if (event.key !== 'Enter' && event.key !== ' ') {
          return;
        }
        event.preventDefault();
        props.onOpen();
      }}
    >
      {props.onEdit === undefined ? null : (
        /*
         * **编辑排在删除左边**：破坏性的那一枚留在最外侧。整张卡是可点的
         * （`role="button"`），因此这一枚必须拦住冒泡——不拦的话点一下编辑会同时
         * 开出详情弹窗，而编辑表单在它后面。
         */
        <span
          className={styles.cardEdit}
          data-with-remove={String(card.removable === true && props.onRemove !== undefined)}
          onClick={(event) => {
            event.stopPropagation();
          }}
          onKeyDown={(event) => {
            event.stopPropagation();
          }}
        >
          <Button
            type="text"
            size="small"
            htmlType="button"
            className={styles.cardEditBtn ?? ''}
            aria-label={`编辑 ${card.kind === 'team' ? 'Agent 小队' : 'Agent'} ${
              card.displayName ?? card.id
            }`}
            data-summon-edit={card.id}
            icon={<PencilSimple size={15} />}
            onClick={props.onEdit}
          />
        </span>
      )}
      {card.removable === true && props.onRemove !== undefined ? (
        <RemoveControl
          id={card.id}
          label={`${card.kind === 'expert' ? 'Agent' : 'Agent 小队'} ${card.id}`}
          scope="summon"
          message={
            card.source === 'package'
              ? `删除后将卸载提供该内容的整个插件；同一插件提供的工具、命令、其他 Agent 与 Agent 小队也会一并移除。已经载入的代码需要重新启动 ${BRAND_NAME} 才能彻底清除。`
              : '删除后将从当前工作区移除这个 Agent 小队及其团章。此操作不会删除历史会话记录。'
          }
          onConfirm={() =>
            props.onRemove?.({ kind: card.kind, id: card.id }) ?? Promise.resolve(false)
          }
        />
      ) : null}
      <span className={styles.cardAvatar} data-tone={tone} aria-hidden>
        <AgentAvatar
          {...(cardAvatarOf(card) === undefined ? {} : { avatar: cardAvatarOf(card) })}
          icon={card.kind === 'team' ? 'users-round' : 'bot'}
          fallback={cardFaceOf(card)}
          size={18}
          fill
        />
      </span>
      <span className={styles.cardProfession} data-summon-title="true">
        {lines.title}
      </span>
      {lines.subtitle === '' ? null : (
        <span className={styles.cardName} data-summon-sub="true">
          {lines.subtitle}
        </span>
      )}
      {blurb === '' ? null : <span className={styles.cardBlurb}>{blurb}</span>}
      {tags.length === 0 ? null : (
        <span className={styles.tagRow}>
          {tags.map((tag) => (
            <span key={tag} className={styles.tag} data-tone={tone} data-summon-tag="true">
              {tag}
            </span>
          ))}
        </span>
      )}
    </Card>
  );
}

/*
 * **这里曾经打算再放一个「悬停时右上角出『召唤』」的直达钮**（D5 卡片那一段）。
 * 没做，而且没把它留成一个没人调的导出——`ComposerTeam.tsx` 那 96 行出生即孤儿，
 * 就是从"先写着，以后接"开始的。召唤这件事今天有三条真路（详情弹窗的通栏、`/`、
 * `+`），第四条等到有人真的要它再说。
 */
