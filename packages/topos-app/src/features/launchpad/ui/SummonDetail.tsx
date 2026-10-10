import type { SummonRef } from '@topos/core/protocol';
import { Button } from 'antd';
import { PencilSimple, Sparkle } from '@phosphor-icons/react';
import { AppModal } from '../../../shared/ui/AppOverlay.js';

import { toneOfName } from '../../../shared/lib/agent-identity.js';
import { AgentAvatar } from '../../../shared/ui/AgentAvatar.js';
import { RemoveControl } from '../../../shared/ui/RemoveControl.js';
import {
  cardAvatarOf,
  memberLinesOf,
  rosterOf,
  summonRefOfCard,
  summonBlurbOf,
  summonLinesOf,
  summonTagsOf,
  type SummonCard,
  type SummonPerson,
} from '../model/summon-catalog.js';
import { cardFaceOf, personFaceOf } from '@topos/ui/features/launchpad/ui/summon-face.js';
import styles from './summon.module.css';

/**
 * 一位专家 / 一个专家团的**详情**（D5）：能力介绍、擅长领域、「试试这样问我」、
 * 团队才有的成员名单，底部一条通栏「召唤 X」。
 *
 * ## 每一节都有「没有就不摆」这条闸
 *
 * 展示面那七栏是可选的，而空着的一节在屏幕上不是"信息少一点"，是**一个看起来坏掉的
 * 区块**——一个标题下面什么都没有。用户读不出那是"这个包没写"还是"没读出来"。
 * 因此每一节都判过才画，包括那条通栏（没有召唤能力就不摆一个点了没反应的钮）。
 *
 * ## 头像位落回按名取色
 *
 * D3 那条文件服务推后了，本仓一张头像都没有。落回既有那套「按名字哈希取色 + 图标」
 * ——一个专家因为没有头像就整张卡不渲染，是把装饰当成了必需。
 */
/**
 * 这张卡在**详情弹窗里**摆哪些管理动作。**两件都可选，给不出即那一枚不摆。**
 *
 * 自建 Agent 的改与删收在这里（`topos-agent-modal-builders` D2）：它们从前在
 * 「本工作区」那张表的「⋯」菜单上，那张表整个撤了。收进详情而不是摆回卡面，
 * 是因为一片网格里每张卡都挂两枚操作钮时，用户第一眼读到的是一排按钮而不是一排人。
 *
 * **随应用提供的那些两件都给不出**：它们的正文住在包里，`agent.save` 只写
 * `<ws>/agents/`。判据与动作合在一格（`AgentCatalogSlotProps` 上写着为什么）。
 */
export interface SummonDetailActions {
  readonly onEdit?: (() => void) | undefined;
  readonly onRemove?: (() => Promise<void>) | undefined;
}

/** 这一档在文字里叫什么。**只有两档**，与卡片、删除确认那几处同一份说法。 */
function kindLabelOf(card: SummonCard): string {
  return card.kind === 'group' ? 'Agent 小队' : 'Agent';
}

export function SummonDetail(props: {
  card: SummonCard;
  onClose: () => void;
  /** 这张卡的管理动作。**不给即弹窗里一枚管理钮都不摆**，与从前逐字相同。 */
  actions?: SummonDetailActions | undefined;
  /**
   * 召唤他：**新建一个任务，把他召到那一个上，并把开场白带进输入框**。
   * **不给即不摆那条通栏，「试试这样问我」也整节不摆**——两处点下去都是同一件事，
   * 摆一个点了没反应的钮比不摆更糟。
   *
   * 开场白是**第二个入参而不是另一个回调**：召唤与带话必须是同一次动作。分成两个
   * 回调之后，"先填字还是先建任务"就成了调用方每处各答一次的问题，而答错的那一处
   * 会把话填进上一条会话的输入框里，且不报错。
   */
  onSummon?: ((ref: SummonRef, prompt: string) => void) | undefined;
}) {
  const { card } = props;
  const tone = toneOfName(card.id);
  const lines = summonLinesOf(card);
  const blurb = summonBlurbOf(card);
  const tags = summonTagsOf(card);
  const prompts = card.quickPrompts ?? [];
  const roster = card.kind === 'group' ? rosterOf(card) : [];
  /*
   * **开场白缺省取 `quickPrompts` 第一条**（用户的原话：召唤时带入 `quickPrompts`
   * 中的 zh）。一条都没写的包给空串——**空的时候任务照建，只是不带话**，
   * 不建的话用户点了召唤什么都没发生，而他分不清是包没写开场白还是召唤坏了。
   */
  const summon = (prompt: string): void => {
    props.onSummon?.(summonRefOfCard(card), prompt);
    props.onClose();
  };
  return (
    <AppModal open centered width={640} footer={null} title={null} onCancel={props.onClose}>
      <div className={styles.detail} data-summon-detail={card.id} data-summon-kind={card.kind}>
        <div className={styles.detailHead}>
          <span className={styles.detailAvatar} data-tone={tone} aria-hidden>
            <AgentAvatar
              {...(cardAvatarOf(card) === undefined ? {} : { avatar: cardAvatarOf(card) })}
              icon={card.kind === 'group' ? 'users-round' : 'bot'}
              fallback={cardFaceOf(card)}
              size={22}
              fill
            />
          </span>
          <span className={styles.copy}>
            <span className={styles.cardProfession} data-summon-title="true">
              {lines.title}
            </span>
            {lines.subtitle === '' ? null : (
              <span className={styles.cardName} data-summon-sub="true">
                {lines.subtitle}
              </span>
            )}
          </span>
        </div>
        {blurb === '' ? null : (
          <section className={styles.section}>
            <span className={styles.sectionTitle}>能力介绍</span>
            <p className={styles.sectionBody} data-summon-blurb="true">
              {blurb}
            </p>
          </section>
        )}
        {tags.length === 0 ? null : (
          <section className={styles.section}>
            <span className={styles.sectionTitle}>擅长领域</span>
            <div className={styles.tagRow}>
              {tags.map((tag) => (
                <span key={tag} className={styles.tag} data-tone={tone} data-summon-tag="true">
                  {tag}
                </span>
              ))}
            </div>
          </section>
        )}
        {prompts.length === 0 || props.onSummon === undefined ? null : (
          <section className={styles.section}>
            <span className={styles.sectionTitle}>试试这样问我</span>
            {prompts.map((prompt) => (
              <Button
                key={prompt}
                type="text"
                htmlType="button"
                className={styles.prompt ?? ''}
                data-summon-prompt="true"
                onClick={() => {
                  /*
                   * 与下面那条通栏**是同一件事**，只是换了一句开场白：新建任务、
                   * 召唤他、把这句话带进去。只填字的话用户得自己再点一次召唤，
                   * 而他刚点的正是"以这位的身份回答这句话"；只召唤的话那句话不知去向。
                   */
                  summon(prompt);
                }}
              >
                {prompt}
              </Button>
            ))}
          </section>
        )}
        {roster.length === 0 ? null : (
          <section className={styles.section} data-summon-roster="true">
            <span className={styles.sectionTitle}>团队成员</span>
            <div className={styles.roster}>
              {roster.map((member) => (
                <MemberRow key={member.id} member={member} />
              ))}
            </div>
          </section>
        )}
        {/*
         * **一枚都没有时整条不摆**：一条空的动作条在屏幕上与"坏了"同形，
         * 与上面每一节同一条闸。
         */}
        {props.onSummon === undefined &&
        props.actions?.onEdit === undefined &&
        props.actions?.onRemove === undefined ? null : (
          <div className={styles.detailFoot}>
            {props.actions?.onEdit === undefined ? null : (
              <Button
                htmlType="button"
                icon={<PencilSimple size={14} />}
                data-summon-edit={card.id}
                aria-label={`编辑 ${kindLabelOf(card)} ${lines.title}`}
                onClick={props.actions.onEdit}
              >
                编辑
              </Button>
            )}
            {/*
             * **删除仍走那枚带确认的控件**，与卡面上那一份同一个：确认文案、失败
             * 提示与焦点归位都在它里面，另写一套必然只做对其中两件。
             */}
            {props.actions?.onRemove === undefined ? null : (
              <RemoveControl
                id={card.id}
                label={`${kindLabelOf(card)} ${lines.title}`}
                scope="summon"
                message="删除后将从当前工作区移除这个 Agent 的角色与运行时绑定。已有的任务和会话记录不会被删除。"
                onConfirm={props.actions.onRemove}
              />
            )}
            {props.onSummon === undefined ? null : (
              <Button
                type="primary"
                htmlType="button"
                className={styles.summonBtn ?? ''}
                icon={<Sparkle size={14} />}
                data-summon-do={card.id}
                onClick={() => {
                  summon(prompts[0] ?? '');
                }}
              >
                {`召唤 ${lines.title}`}
              </Button>
            )}
          </div>
        )}
      </div>
    </AppModal>
  );
}

/**
 * 名单上的一行。**两行字走 `memberLinesOf`**，与卡片同一条。
 *
 * 此前这里是「人名退到职业、职业退到 agent 名」，而宿主那侧 `teamDisplayOf` 已经
 * 把两栏都退到了 `id`——两处各退一次的结果是同一个标识一大一小印两遍
 * （`data-analyst data-analyst`）。现在第二行与第一行相同即整行不摆。
 */
function MemberRow(props: { member: SummonPerson }) {
  const { member } = props;
  const tone = toneOfName(member.id);
  const lines = memberLinesOf(member);
  return (
    <div
      className={styles.member}
      data-summon-member={member.id}
      {...(member.lead ? { 'data-summon-lead': 'true' } : {})}
    >
      <span className={styles.avatar} data-tone={tone} aria-hidden>
        <AgentAvatar
          {...(member.avatar === undefined ? {} : { avatar: member.avatar })}
          icon="bot"
          fallback={personFaceOf(member)}
          size={14}
          fill
        />
      </span>
      <span className={styles.memberCopy}>
        <span className={styles.memberName}>{lines.title}</span>
        {lines.subtitle === '' ? null : <span className={styles.memberRole}>{lines.subtitle}</span>}
      </span>
      {member.lead ? <span className={styles.leadBadge}>主理人</span> : null}
    </div>
  );
}
