/**
 * 团队活动分区（`conversation-inspector` 槽 `team-activity`，硬切 C6-5，design §23.22 S-APP-20）。
 *
 * 名册来自平台的召唤目录（与 App 画目录用的同一份卡），工作项与黑板游标经本插件的 control 读；
 * 会话脉冲一变就重读。会话召唤的不是本插件呈现得了的一组时报「无内容」，分区不占版面。
 * 可见时报 `absorbsActivity`：App 自带的「任务」分区因此不再重复列本插件与它依赖插件的活动行
 * （与迁移前「有团队时任务行交给团队分区」同一个外观）。
 */
import zhCN from 'antd/locale/zh_CN';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import type { WorkItemView } from '@topos/plugin-work/wire';
import {
  avatarsByAgentOf,
  summonedGroupOf,
  type SummonCard,
  type SummonCatalog,
} from '@topos/ui/agent.js';
import { SurfaceConfigProvider } from '@topos/ui/shared/theme/SurfaceConfigProvider.js';
import { AgentAvatarProvider } from '@topos/ui/shared/ui/AgentAvatar.js';

import type { BlackboardCursor } from '../blackboard-cursor.js';
import {
  conversationOf,
  reportHeight,
  surfaceAvatarSource,
  type SurfaceAppearance,
  type SurfaceConversation,
} from '../surface-shared/platform.js';
import { TeamActivityPanel } from './TeamActivityPanel.js';
import styles from './team-activity.module.css';

const BUTTON_CONFIG = { autoInsertSpace: false } as const;
/** 轮询当前会话的间隔：与平台其余会话内界面同一档（一次本地调用，不出进程）。 */
const PULSE_INTERVAL_MS = 750;

interface Activity {
  readonly tree: readonly WorkItemView[];
  readonly board?:
    | {
        readonly entries: readonly { readonly topic: string; readonly seq: number }[];
        readonly cursor: BlackboardCursor;
      }
    | undefined;
}

function catalogOf(value: unknown): SummonCatalog {
  const items = (value as { readonly items?: unknown } | undefined)?.items;
  const cards = (Array.isArray(items) ? items : []) as readonly SummonCard[];
  return {
    experts: cards.filter((one) => one.kind === 'expert'),
    groups: cards.filter((one) => one.kind === 'group'),
  };
}

function activityOf(value: unknown): Activity {
  const row = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
  const tree = (Array.isArray(row.tree) ? row.tree : []) as readonly WorkItemView[];
  const board = row.board as Activity['board'];
  return board === undefined ? { tree } : { tree, board };
}

function useConversation(client: PluginSurfaceClient): SurfaceConversation | undefined {
  const [conversation, setConversation] = useState<SurfaceConversation | undefined>(undefined);
  useEffect(() => {
    let live = true;
    const read = () => {
      void client
        .call('conversation.current')
        .then((value) => {
          const next = conversationOf(value);
          if (live) {
            setConversation((previous) =>
              JSON.stringify(previous) === JSON.stringify(next) ? previous : next,
            );
          }
        })
        .catch(() => undefined);
    };
    read();
    const timer = window.setInterval(read, PULSE_INTERVAL_MS);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [client]);
  return conversation;
}

function useSummons(client: PluginSurfaceClient, summon: string): SummonCatalog {
  const [catalog, setCatalog] = useState<SummonCatalog>({ experts: [], groups: [] });
  useEffect(() => {
    void client
      .call('catalog.read', { kind: 'summons' })
      .then((value) => setCatalog(catalogOf(value)))
      .catch(() => undefined);
  }, [client, summon]);
  return catalog;
}

export function TeamActivitySurface(props: {
  readonly client: PluginSurfaceClient;
  readonly appearance: SurfaceAppearance;
  readonly root: HTMLElement;
}) {
  const { client } = props;
  const conversation = useConversation(client);
  const catalog = useSummons(client, JSON.stringify(conversation?.summon ?? null));
  const card = summonedGroupOf(catalog, conversation?.summon);
  const [activity, setActivity] = useState<Activity>({ tree: [] });
  useEffect(() => {
    if (conversation === undefined || card === undefined) {
      return;
    }
    let live = true;
    void client
      .callControl('team.activity.read', { sessionId: conversation.sessionId, team: card.id })
      .then((value) => {
        if (live) {
          setActivity(activityOf(value));
        }
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [client, conversation, card]);
  const present = useRef({ active: false, count: 0 });
  present.current = { active: card !== undefined, count: card?.members.length ?? 0 };
  useEffect(
    () =>
      reportHeight(client, props.root, () => ({
        active: present.current.active,
        ...(present.current.active
          ? { count: present.current.count, absorbsActivity: true }
          : { absorbsActivity: false }),
      })),
    [client, props.root],
  );
  useEffect(() => {
    void client
      .report(
        card === undefined
          ? { active: false, absorbsActivity: false }
          : { active: true, count: card.members.length, absorbsActivity: true },
      )
      .catch(() => undefined);
  }, [client, card]);
  const avatars = useMemo(() => avatarsByAgentOf(catalog), [catalog]);
  const source = useMemo(() => surfaceAvatarSource(client), [client]);
  /*
   * **Provider 无论有没有团队都要挂上。** 入口开了 `waitForThemeCommit`，平台等这里写下的
   * `data-theme-committed` 才算界面就绪；没有团队时若整个返回 `null`，确认永远发不出来，
   * 宿主 10 秒后判超时，把本该隐藏的分区改成「未能加载」。
   */
  return (
    <SurfaceConfigProvider
      locale={zhCN}
      scheme={props.appearance.scheme}
      typeSize={props.appearance.typeSize}
      button={BUTTON_CONFIG}
    >
      {card === undefined ? null : (
        <AgentAvatarProvider source={source} avatars={avatars}>
          <div className={styles.inspector}>
            <TeamActivityPanel
              card={card}
              tree={activity.tree}
              board={activity.board}
              onReveal={async (key) => {
                const reply = (await client
                  .call('conversation.reveal', { key })
                  .catch(() => undefined)) as { readonly revealed?: unknown } | undefined;
                return reply?.revealed === true;
              }}
            />
          </div>
        </AgentAvatarProvider>
      )}
    </SurfaceConfigProvider>
  );
}
