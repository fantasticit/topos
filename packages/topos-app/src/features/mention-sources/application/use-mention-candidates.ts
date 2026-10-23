/**
 * `@` 候选的取用（design §23.22）：作用域（工作区、会话、当前召唤、来源集合）一变就重取，`@` 列表
 * 每次打开再取一次（插件那一侧的名单会在会话中途变）。**过期答复一律丢弃**：答复回来时作用域
 * 已经换了的那一份不许落到新作用域的列表里——否则切会话的那一刻，上一条会话的候选会挂在这一条上。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SummonRef } from '@topos/core/protocol';

import {
  MENTION_CANDIDATE_LIMIT,
  dormantMentionSourcesOf,
  mentionSectionOf,
  mentionSourcesOf,
  type DormantMentionSource,
  type MentionSection,
  type MentionSource,
} from '../model/mention-sources.js';

interface MentionBridge {
  call(method: string, params?: Record<string, unknown>): Promise<unknown>;
}

export interface MentionScope {
  readonly workspaceId: string;
  readonly sessionId?: string | undefined;
  readonly summon?: SummonRef | null | undefined;
}

export interface MentionPort {
  readonly sections: readonly MentionSection[];
  readonly slashSections?: readonly MentionSection[] | undefined;
  /** 所属插件已停用的来源：`@` 列表底部据此画一行通用提示（S-APP-17）。 */
  readonly dormant: readonly DormantMentionSource[];
  refresh(): void;
}

type CatalogRows = Parameters<typeof mentionSourcesOf>[0];

const NO_SWITCHES: readonly { readonly packageName: string; readonly enabled: boolean }[] = [];

function paramsOf(scope: MentionScope): Record<string, unknown> {
  return {
    workspaceId: scope.workspaceId,
    limit: MENTION_CANDIDATE_LIMIT,
    ...(scope.sessionId === undefined ? {} : { sessionId: scope.sessionId }),
    ...(scope.summon === undefined || scope.summon === null
      ? {}
      : { summon: { provider: scope.summon.provider, id: scope.summon.id } }),
  };
}

/** 问每一份来源要一节。**一份来源失败不连累别的**：失败的那一节当没有候选。 */
export async function listMentionSections(
  bridge: MentionBridge,
  sources: readonly MentionSource[],
  scope: MentionScope,
): Promise<readonly MentionSection[]> {
  const params = paramsOf(scope);
  const answered = await Promise.allSettled(
    sources.map(async (source) =>
      mentionSectionOf(
        await bridge.call('plugin.call', { pluginId: source.owner, method: source.list, params }),
        source,
      ),
    ),
  );
  return answered.flatMap((one) => (one.status === 'fulfilled' ? [one.value] : []));
}

function scopeKeyOf(scope: MentionScope, sources: readonly MentionSource[]): string {
  return JSON.stringify([
    scope.workspaceId,
    scope.sessionId ?? null,
    scope.summon?.provider ?? null,
    scope.summon?.id ?? null,
    sources.map((source) => [source.owner, source.id, source.list]),
  ]);
}

export function useMentionCandidates(input: {
  readonly bridge: MentionBridge | undefined;
  readonly catalog: CatalogRows;
  readonly scope: MentionScope;
  /** 启停开关：关着的插件不列它的来源、改记为已停用。 */
  readonly switches?: readonly { readonly packageName: string; readonly enabled: boolean }[];
}): MentionPort {
  const switches = input.switches ?? NO_SWITCHES;
  const sources = useMemo(
    () => mentionSourcesOf(input.catalog, switches),
    [input.catalog, switches],
  );
  const dormant = useMemo(
    () => dormantMentionSourcesOf(input.catalog, switches),
    [input.catalog, switches],
  );
  const key = scopeKeyOf(input.scope, sources);
  const [answer, setAnswer] = useState<{
    readonly key: string;
    readonly sections: readonly MentionSection[];
  }>({ key: '', sections: [] });
  const latest = useRef({ key, bridge: input.bridge, scope: input.scope, sources });
  const requestId = useRef(0);
  latest.current = { key, bridge: input.bridge, scope: input.scope, sources };

  const refresh = useCallback(() => {
    const current = latest.current;
    const id = ++requestId.current;
    setAnswer((previous) =>
      previous.key === current.key && previous.sections.length === 0
        ? previous
        : { key: current.key, sections: [] },
    );
    if (current.bridge === undefined || current.scope.workspaceId === '') {
      return;
    }
    if (current.sources.length === 0) {
      return;
    }
    void listMentionSections(current.bridge, current.sources, current.scope).then((sections) => {
      if (
        requestId.current === id &&
        latest.current.key === current.key &&
        latest.current.bridge === current.bridge
      ) {
        setAnswer({ key: current.key, sections });
      }
    });
  }, []);

  useEffect(() => {
    refresh();
  }, [key, input.bridge, refresh]);

  return {
    sections:
      answer.key === key ? answer.sections.filter((section) => section.trigger !== 'slash') : [],
    slashSections:
      answer.key === key ? answer.sections.filter((section) => section.trigger === 'slash') : [],
    dormant,
    refresh,
  };
}
