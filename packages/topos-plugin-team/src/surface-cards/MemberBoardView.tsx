/**
 * 名册 + 黑板的取数层：黑板经本插件的 control 读（团队名取自卡上），随会话脉冲重读。
 */
import { useEffect, useState } from 'react';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

import { conversationOf } from '../surface-shared/platform.js';
import { TeamBoard } from './MemberBoard.js';
import { emptyCardBoard, type BoardEntry, type CardBoard, type TeamMemberRow } from './model.js';

/** 轮询当前会话的间隔：与平台其余会话内界面同一档（一次本地调用，不出进程）。 */
const PULSE_INTERVAL_MS = 750;

function entryOf(value: unknown): BoardEntry | undefined {
  const row = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
  return typeof row.seq === 'number' &&
    typeof row.by === 'string' &&
    typeof row.topic === 'string' &&
    typeof row.content === 'string'
    ? {
        seq: row.seq,
        by: row.by,
        topic: row.topic,
        content: row.content,
        at: typeof row.at === 'number' ? row.at : 0,
      }
    : undefined;
}

export function cardBoardOf(value: unknown): CardBoard {
  const row = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
  const entries = (Array.isArray(row.entries) ? row.entries : []).flatMap((one) => {
    const entry = entryOf(one);
    return entry === undefined ? [] : [entry];
  });
  const cursor = Object.create(null) as Record<string, number>;
  const rawCursor = (
    typeof row.cursor === 'object' && row.cursor !== null ? row.cursor : {}
  ) as Record<string, unknown>;
  for (const [topic, seq] of Object.entries(rawCursor)) {
    if (typeof seq === 'number') {
      cursor[topic] = seq;
    }
  }
  const owned = new Set(
    (Array.isArray(row.owned) ? row.owned : []).filter(
      (one): one is string => typeof one === 'string',
    ),
  );
  return { entries, cursor, owned };
}

export function MemberBoardView(props: {
  readonly client: PluginSurfaceClient;
  readonly members: readonly (TeamMemberRow & { readonly revealKey?: string })[];
}) {
  const { client } = props;
  const team = props.members.find((one) => one.team !== undefined)?.team;
  const [board, setBoard] = useState<CardBoard>(emptyCardBoard);
  const [collapse, setCollapse] = useState<{
    readonly cardIds: string;
    readonly values: Readonly<Record<string, boolean>>;
  }>();
  const [sessionId, setSessionId] = useState<string>();
  const cardIds = props.members.map((one) => one.id).join('\u0000');
  useEffect(() => {
    if (cardIds === '') {
      return;
    }
    let live = true;
    setCollapse(undefined);
    setSessionId(undefined);
    void client
      .call('conversation.current')
      .then((value) => {
        const conversation = conversationOf(value);
        if (live && conversation !== undefined) {
          setSessionId(conversation.sessionId);
          return client.callControl('team.cards.collapse.read', {
            sessionId: conversation.sessionId,
            cardIds: cardIds.split('\u0000'),
          });
        }
        return {};
      })
      .then((value) => {
        if (live) {
          setCollapse({
            cardIds,
            values:
              typeof value === 'object' && value !== null ? (value as Record<string, boolean>) : {},
          });
        }
      })
      .catch(() => {
        if (live) {
          setCollapse({ cardIds, values: {} });
        }
      });
    return () => {
      live = false;
    };
  }, [client, cardIds]);
  useEffect(() => {
    if (team === undefined) {
      return;
    }
    let live = true;
    let pulse = -1;
    const read = async () => {
      const conversation = conversationOf(await client.call('conversation.current'));
      if (!live || conversation === undefined || conversation.pulse === pulse) {
        return;
      }
      pulse = conversation.pulse;
      const value = await client.callControl('team.cards.board', {
        team,
        sessionId: conversation.sessionId,
      });
      if (live) {
        setBoard(cardBoardOf(value));
      }
    };
    void read().catch(() => undefined);
    const timer = window.setInterval(() => void read().catch(() => undefined), PULSE_INTERVAL_MS);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [client, team]);
  if (props.members.length > 0 && collapse?.cardIds !== cardIds) {
    return null;
  }
  return (
    <TeamBoard
      members={props.members}
      board={board}
      collapsed={collapse?.values}
      onCollapseChange={(id, collapsed) => {
        setCollapse((current) => ({
          cardIds,
          values: { ...current?.values, [id]: collapsed },
        }));
        if (sessionId !== undefined) {
          void client
            .callControl('team.cards.collapse.write', {
              sessionId,
              cardId: id,
              collapsed,
            })
            .catch(() => undefined);
        }
      }}
    />
  );
}
