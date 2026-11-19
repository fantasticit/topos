import type { SummonRef } from '@topos/core/protocol';
import { Card, Popconfirm } from 'antd';
import { Button, Input } from '@topos/ui/controls.js';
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
  if (cards.length === 0) {
    return <div className={styles.empty}>还没有可用的智能体。</div>;
  }
  return (
    <div className={styles.catalog} data-owner-summon-catalog="true">
      <Input
        type="search"
        allowClear
        aria-label="搜索智能体"
        placeholder="搜索名称、角色或能力"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      {visible.length === 0 ? (
        <div className={styles.empty}>
          <span>没有匹配的智能体</span>
          <Button onClick={() => setQuery('')}>清除搜索</Button>
        </div>
      ) : null}
      <div className={styles.grid}>
        {visible.map((card) => (
          <CatalogCard
            card={card}
            key={`${card.provider}:${card.id}`}
            onOpen={() => setOpenRef(summonRefOfCard(card))}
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
    </div>
  );
}

function CatalogCard(props: { readonly card: SummonCard; readonly onOpen: () => void }) {
  const { card } = props;
  const lines = summonLinesOf(card);
  const tags = summonTagsOf(card);
  const tone = toneOfName(card.id);
  return (
    <Card
      className={styles.card ?? ''}
      data-summon-card={card.id}
      data-summon-kind={card.kind}
      role="button"
      tabIndex={0}
      aria-label={`${lines.title}，打开详情`}
      onClick={props.onOpen}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          props.onOpen();
        }
      }}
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
