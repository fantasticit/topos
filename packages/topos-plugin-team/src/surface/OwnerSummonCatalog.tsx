import type { SummonRef } from '@topos/core/protocol';
import { Card, Popconfirm } from 'antd';
import { Button } from '@topos/ui/controls.js';
import { ActionButton, CollectionShell } from '@topos/ui/v6.js';
import { PencilSimple, Sparkle, Trash } from '@phosphor-icons/react';
import { useMemo, useState, type ReactNode } from 'react';

import { AgentAvatar } from '@topos/ui/agent.js';
import {
  cardAvatarOf,
  memberLinesOf,
  rosterOf,
  summonBlurbOf,
  summonLinesOf,
  summonRefOfCard,
  summonTagsOf,
  type SummonCard,
  type SummonPerson,
} from '@topos/ui/agent.js';
import { cardFaceOf, personFaceOf } from '@topos/ui/agent.js';
import { toneOfName } from '@topos/ui/shared/lib/agent-identity.js';
import { AppModal } from '@topos/ui/shared/ui/AppOverlay.js';

import styles from './owner-summon-catalog.module.css';

export interface OwnerCatalogActions {
  readonly onEdit?: (() => void) | undefined;
  readonly onRemove?: (() => Promise<void>) | undefined;
}

export function OwnerSummonCatalog(props: {
  readonly cards: readonly SummonCard[];
  readonly omits?: ((card: SummonCard) => boolean) | undefined;
  readonly actionsOf?: ((card: SummonCard) => OwnerCatalogActions | undefined) | undefined;
  readonly onSummon?: ((ref: SummonRef, prompt: string) => void) | undefined;
}) {
  const cards = useMemo(
    () => props.cards.filter((card) => props.omits?.(card) !== true),
    [props.cards, props.omits],
  );
  const [query, setQuery] = useState('');
  const visible = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase();
    return normalized === ''
      ? cards
      : cards.filter((card) =>
          [card.displayName, card.profession, card.displayDescription, ...summonTagsOf(card)]
            .filter(Boolean)
            .join(' ')
            .toLocaleLowerCase()
            .includes(normalized),
        );
  }, [cards, query]);
  const [openRef, setOpenRef] = useState<SummonRef>();
  const open = cards.find((card) => card.provider === openRef?.provider && card.id === openRef.id);
  let status: 'empty' | 'no-results' | 'ready' = 'ready';
  if (cards.length === 0) {
    status = 'empty';
  } else if (visible.length === 0) {
    status = 'no-results';
  }
  return (
    <CollectionShell
      layout="rows"
      title="智能体"
      headingPresentation="hidden"
      searchPresentation="expandable"
      query={query}
      onQuery={setQuery}
      status={status}
      empty={{ title: '尚无可用智能体', description: '新建智能体，配置工作指令与权限。' }}
    >
      <div className={styles.grid}>
        {visible.map((card) => (
          <CatalogCard
            card={card}
            key={`${card.provider}:${card.id}`}
            onOpen={() => setOpenRef(summonRefOfCard(card))}
            actions={props.actionsOf?.(card)}
            onSummon={props.onSummon}
          />
        ))}
      </div>
      {open === undefined ? null : (
        <CatalogDetail
          card={open}
          actions={props.actionsOf?.(open)}
          onClose={() => setOpenRef(undefined)}
          onSummon={props.onSummon}
        />
      )}
    </CollectionShell>
  );
}

function CatalogCard(props: {
  readonly card: SummonCard;
  readonly onOpen: () => void;
  readonly actions?: OwnerCatalogActions | undefined;
  readonly onSummon?: ((ref: SummonRef, prompt: string) => void) | undefined;
}) {
  const { card } = props;
  const lines = summonLinesOf(card);
  const tags = summonTagsOf(card);
  const tone = toneOfName(card.id);
  return (
    <Card
      className={styles.card ?? ''}
      data-summon-card={card.id}
      data-summon-kind={card.kind}
      aria-label={`${lines.title}，打开详情`}
    >
      <span className={styles.cardAvatar} data-tone={tone} aria-hidden="true">
        <AgentAvatar
          avatar={cardAvatarOf(card)}
          icon={card.kind === 'group' ? 'users-round' : 'bot'}
          fallback={cardFaceOf(card)}
          size={18}
          fill
        />
      </span>
      <strong className={styles.cardTitle}>{lines.title}</strong>
      {lines.subtitle === '' ? null : <span className={styles.cardSubtitle}>{lines.subtitle}</span>}
      {summonBlurbOf(card) === '' ? null : (
        <span className={styles.cardBlurb}>{summonBlurbOf(card)}</span>
      )}
      {tags.length === 0 ? null : (
        <span className={styles.tagRow}>
          {tags.map((tag) => (
            <span className={styles.tag} key={tag}>
              {tag}
            </span>
          ))}
        </span>
      )}
      <div className={styles.cardActions}>
        <span>{props.actions?.onEdit === undefined ? '随应用提供' : '工作区配置'}</span>
        <ActionButton onClick={props.actions?.onEdit ?? props.onOpen}>配置</ActionButton>
        <ActionButton
          emphasis="primary"
          disabled={props.onSummon === undefined}
          onClick={() => props.onSummon?.(summonRefOfCard(card), '')}
        >
          开始任务
        </ActionButton>
      </div>
    </Card>
  );
}

function CatalogDetail(props: {
  readonly card: SummonCard;
  readonly actions?: OwnerCatalogActions | undefined;
  readonly onClose: () => void;
  readonly onSummon?: ((ref: SummonRef, prompt: string) => void) | undefined;
}) {
  const { card } = props;
  const lines = summonLinesOf(card);
  const tags = summonTagsOf(card);
  const prompts = card.quickPrompts ?? [];
  const roster = card.kind === 'group' ? rosterOf(card) : [];
  const tone = toneOfName(card.id);
  const summon = (prompt: string) => {
    props.onSummon?.(summonRefOfCard(card), prompt);
    props.onClose();
  };
  return (
    <AppModal
      open
      centered
      width={640}
      footer={<DetailActions {...props} summon={summon} />}
      title={null}
      onCancel={props.onClose}
    >
      <div className={styles.detail} data-summon-detail={card.id}>
        <header className={styles.detailHead}>
          <span className={styles.detailAvatar} data-tone={tone} aria-hidden="true">
            <AgentAvatar
              avatar={cardAvatarOf(card)}
              icon={card.kind === 'group' ? 'users-round' : 'bot'}
              fallback={cardFaceOf(card)}
              size={22}
              fill
            />
          </span>
          <span className={styles.detailIdentity}>
            <strong>{lines.title}</strong>
            {lines.subtitle === '' ? null : <span>{lines.subtitle}</span>}
          </span>
        </header>
        {summonBlurbOf(card) === '' ? null : (
          <DetailSection title="能力介绍">
            <p>{summonBlurbOf(card)}</p>
          </DetailSection>
        )}
        {tags.length === 0 ? null : (
          <DetailSection title="擅长领域">
            <div className={styles.tagRow}>
              {tags.map((tag) => (
                <span className={styles.tag} key={tag}>
                  {tag}
                </span>
              ))}
            </div>
          </DetailSection>
        )}
        {prompts.length === 0 || props.onSummon === undefined ? null : (
          <DetailSection title="试试这样问我">
            {prompts.map((prompt) => (
              <Button className={styles.prompt ?? ''} key={prompt} onClick={() => summon(prompt)}>
                {prompt}
              </Button>
            ))}
          </DetailSection>
        )}
        {roster.length === 0 ? null : (
          <DetailSection title="团队成员">
            <div className={styles.roster}>
              {roster.map((person) => (
                <MemberRow key={person.id} person={person} />
              ))}
            </div>
          </DetailSection>
        )}
      </div>
    </AppModal>
  );
}

function DetailSection(props: { readonly title: string; readonly children: ReactNode }) {
  return (
    <section className={styles.section}>
      <span className={styles.sectionTitle}>{props.title}</span>
      {props.children}
    </section>
  );
}

function DetailActions(props: {
  readonly card: SummonCard;
  readonly actions?: OwnerCatalogActions | undefined;
  readonly onSummon?: ((ref: SummonRef, prompt: string) => void) | undefined;
  readonly onClose: () => void;
  readonly summon: (prompt: string) => void;
}) {
  if (
    props.actions?.onEdit === undefined &&
    props.actions?.onRemove === undefined &&
    props.onSummon === undefined
  ) {
    return null;
  }
  const lines = summonLinesOf(props.card);
  return (
    <footer className={styles.detailFoot}>
      {props.actions?.onEdit === undefined ? null : (
        <Button
          icon={<PencilSimple size={14} />}
          onClick={() => {
            props.actions?.onEdit?.();
            props.onClose();
          }}
        >
          编辑
        </Button>
      )}
      {props.actions?.onRemove === undefined ? null : (
        <Popconfirm
          title={`删除 ${lines.title}？`}
          onConfirm={async () => {
            await props.actions?.onRemove?.();
            props.onClose();
          }}
        >
          <Button danger icon={<Trash size={14} />}>
            删除
          </Button>
        </Popconfirm>
      )}
      {props.onSummon === undefined ? null : (
        <Button
          className={styles.summonButton ?? ''}
          type="primary"
          icon={<Sparkle size={14} />}
          onClick={() => props.summon(props.card.quickPrompts?.[0] ?? '')}
        >
          {`召唤 ${lines.title}`}
        </Button>
      )}
    </footer>
  );
}

function MemberRow(props: { readonly person: SummonPerson }) {
  const lines = memberLinesOf(props.person);
  return (
    <div className={styles.member}>
      <span className={styles.memberAvatar} aria-hidden="true">
        <AgentAvatar
          avatar={props.person.avatar}
          icon="bot"
          fallback={personFaceOf(props.person)}
          fill
        />
      </span>
      <span className={styles.memberCopy}>
        <strong>{lines.title}</strong>
        {lines.subtitle === '' ? null : <span>{lines.subtitle}</span>}
      </span>
      {props.person.lead ? <span className={styles.lead}>主理人</span> : null}
    </div>
  );
}
