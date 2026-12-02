/**
 * **会话呈现端口的宿主一半（U18）。**
 *
 * 插件交来一段 agent 帧，宿主只做两件事：以调用方命名空间追加一条扩展事件（封存
 * `agent-events` 展示判定与 `none` 模型判定），然后把同一批帧推给订过这条会话的客户端。
 * **先写后发**：客户端看到的每一帧都能从日志重建；重放由 core 原样展开，宿主不解释帧、
 * 也不认识是哪个插件。
 *
 * 身份由插件运行时按贡献记录传进来（`forPlugin`），代是否仍在运行也由那一侧复验。
 */
import { openSessionContext, type AgentEvent } from '@topos/core';
import { createServerJournal, uiPresentationOf, type ServerJournal } from '@topos/core/protocol';
import { pluginEventType } from '@topos/plugin-contract';
import {
  PLUGIN_PRESENTATION_EVENT_LOCAL,
  type PluginIdentity,
  type PluginPresentOptions,
  type PluginPresentTarget,
  type PluginSessionPresenter,
} from '@topos/plugin-node-api';

import type { ToposHost } from './host.js';

export class PluginPresentationInvalidError extends Error {
  readonly code = 'PLUGIN_PRESENTATION_INVALID';

  constructor(message: string) {
    super(message);
    this.name = 'PluginPresentationInvalidError';
  }
}

/**
 * 实时帧按 (会话, 轮次) 分账：同一轮的帧序号连续，客户端按轮次去重。按轮认领的一轮由平台发的
 * 运行开始、结束帧也记在这同一本账上（`plugin-session-turn.ts`），序号才与插件的帧连得上。
 */
const journals = new WeakMap<ToposHost, Map<string, ServerJournal>>();

export function turnJournalOf(host: ToposHost, sessionId: string, runId: string): ServerJournal {
  let store = journals.get(host);
  if (store === undefined) {
    store = new Map();
    journals.set(host, store);
  }
  const key = `${sessionId}\0${runId}`;
  let journal = store.get(key);
  if (journal === undefined) {
    journal = createServerJournal({ runId });
    store.set(key, journal);
  }
  return journal;
}

function payloadOf(value: PluginPresentOptions['payload']): Readonly<Record<string, unknown>> {
  if (value === undefined) {
    return {};
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new PluginPresentationInvalidError('呈现的记录载荷必须是 JSON 对象。');
  }
  return structuredClone(value);
}

function sealedOf(events: readonly AgentEvent[], options: PluginPresentOptions) {
  const sealed = uiPresentationOf({
    version: 1,
    kind: 'agent-events',
    events,
    ...(options.runId === undefined ? {} : { runId: options.runId }),
    ...(options.correlation === undefined ? {} : { correlation: options.correlation }),
    ...(options.portable === undefined ? {} : { portable: options.portable }),
    ...(options.transcript === false ? { transcript: false } : {}),
  });
  if (sealed?.kind !== 'agent-events') {
    throw new PluginPresentationInvalidError(
      '呈现内容不合规：帧必须带类型、不得冒充运行开始或结束，标准等价呈现只能含协议事件。',
    );
  }
  return sealed;
}

async function record(
  host: ToposHost,
  plugin: PluginIdentity,
  target: PluginPresentTarget,
  sealed: ReturnType<typeof sealedOf>,
  payload: Readonly<Record<string, unknown>>,
): Promise<void> {
  const session = openSessionContext(await host.workspaceOf(target.workspaceId), {
    sessionId: target.sessionId,
  });
  await session.log.append([
    {
      type: 'extension',
      extType: pluginEventType(plugin.id, PLUGIN_PRESENTATION_EVENT_LOCAL),
      at: Date.now(),
      payload,
      modelProjection: { version: 1, kind: 'none' },
      uiPresentation: sealed,
    },
  ]);
}

function live(
  host: ToposHost,
  target: PluginPresentTarget,
  events: readonly AgentEvent[],
  runId: string,
): void {
  // 只推给这台宿主上、属于同一工作区的那条会话；其余客户端重开时从日志重放。
  if (host.sessions.get(target.sessionId)?.workspaceId !== target.workspaceId) {
    return;
  }
  const journal = turnJournalOf(host, target.sessionId, runId);
  for (const event of events) {
    host.emitFrame(target.sessionId, journal.event(event));
  }
}

/** 按插件身份签发呈现端口；插件运行时把它绑进生命周期上下文。 */
export function createPluginSessionPresenter(
  host: ToposHost,
  plugin: PluginIdentity,
): PluginSessionPresenter {
  return Object.freeze({
    async present(
      target: PluginPresentTarget,
      events: readonly AgentEvent[],
      options: PluginPresentOptions = {},
    ) {
      const sealed = sealedOf(events, options);
      const delivery = options.delivery ?? 'both';
      if (options.transcript === false && delivery === 'live') {
        throw new PluginPresentationInvalidError(
          '呈现内容不合规：只留作记录的帧必须落盘，不能只推送。',
        );
      }
      if (delivery !== 'live') {
        await record(host, plugin, target, sealed, payloadOf(options.payload));
      }
      // 只留作记录的帧由别处承载：不推给在线客户端。
      if (delivery !== 'record' && options.transcript !== false) {
        live(host, target, sealed.events, options.runId ?? `presentation-${target.sessionId}`);
      }
    },
  });
}
