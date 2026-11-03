/**
 * 成员卡界面的根（`transcript-card` 槽，design §23.22）：把平台推来的那一组成员卡快照画成一块名册，
 * 下半截是这块黑板上还没有别处说过的留言。
 *
 * 黑板随会话推进重读（平台的 `conversation.current` 带脉冲）：成员收场、团长写板都会让转录前进。
 */
import zhCN from 'antd/locale/zh_CN';
import { useEffect, useMemo, useState } from 'react';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import { avatarsByAgentOf, type SummonCard } from '@topos/ui/agent.js';
import { SurfaceConfigProvider } from '@topos/ui/shared/theme/SurfaceConfigProvider.js';
import { AgentAvatarProvider } from '@topos/ui/shared/ui/AgentAvatar.js';

import { memberCardPayloadOf } from '../protocol/member-cards.js';
import { surfaceAvatarSource, type SurfaceAppearance } from '../surface-shared/platform.js';
import { MemberBoardView } from './MemberBoardView.js';
import type { TeamMemberRow } from './model.js';

const BUTTON_CONFIG = { autoInsertSpace: false } as const;

export function membersOf(
  instances: readonly { readonly key: string; readonly payload: unknown }[],
): readonly (TeamMemberRow & { readonly revealKey: string })[] {
  return instances.flatMap((one) => {
    const card = memberCardPayloadOf(one.payload);
    return card === undefined ? [] : [{ ...card, revealKey: one.key }];
  });
}

export function MemberCardsApp(props: {
  readonly client: PluginSurfaceClient;
  readonly appearance: SurfaceAppearance;
}) {
  const { client } = props;
  const [members, setMembers] = useState<
    readonly (TeamMemberRow & { readonly revealKey: string })[]
  >([]);
  const [summons, setSummons] = useState<unknown>(undefined);
  useEffect(() => client.onInstances((instances) => setMembers(membersOf(instances))), [client]);
  useEffect(() => {
    void client
      .call('catalog.read', { kind: 'summons' })
      .then((value) => setSummons(value))
      .catch(() => undefined);
  }, [client]);
  const avatars = useMemo(() => {
    const items = (summons as { readonly items?: unknown } | undefined)?.items;
    const cards = Array.isArray(items) ? items : [];
    // 平台交来的是已经解析过的召唤卡（与 App 自己画目录用的同一份），按形状分两栏即可。
    const typed = cards as readonly SummonCard[];
    return avatarsByAgentOf({
      experts: typed.filter((one) => one.kind === 'expert'),
      groups: typed.filter((one) => one.kind === 'group'),
    });
  }, [summons]);
  const source = useMemo(() => surfaceAvatarSource(client), [client]);
  return (
    <SurfaceConfigProvider
      locale={zhCN}
      scheme={props.appearance.scheme}
      typeSize={props.appearance.typeSize}
      button={BUTTON_CONFIG}
    >
      <AgentAvatarProvider source={source} avatars={avatars}>
        <MemberBoardView client={client} members={members} />
      </AgentAvatarProvider>
    </SurfaceConfigProvider>
  );
}
