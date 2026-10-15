/**
 * **执行导轨 B1 的 Wire**（真宿主 + 真插件运行时 + 真外部 Agent 插件 + 真团队插件的卡底稿）。
 *
 * 链路：团队插件经成员运行时槽把一位成员交给外部 Agent 插件执行，带上归并键与过程出口 →
 * 外部 Agent 插件把这次执行的段落交回这个出口（按归并键）→ 团队插件把它并进那位成员的卡（实时卡
 * 实例载荷里的 `trail`）。同时：这次执行的过程帧**没有推给在线客户端**（转录顶层不再出现成员的
 * 过程段），但照旧落进团长会话日志（重开会话时按转录的通用规则回放）。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { openSessionLog, type AgentEvent, type WorkspaceContext } from '@topos/core';
import { EXTERNAL_PRESENTATION_EVENT } from '@topos/plugin-external-agent';
import { createNodeProcessSupervisor } from '@topos/plugin-external-agent/node';
import { memberActivityFrameOf, withMemberCards } from '@topos/plugin-team';
import { createPluginExtensionSlotAccess } from '@topos/plugin-runtime';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { replayHistoryInto } from '@/history-replay.js';
import { ToposHost } from '@/host.js';
import { installPluginCatalog } from '@/plugin-catalog-rpc.js';
import { openHostPluginUserScope } from '@/plugin-data-scopes.js';

import { mixedSupervisor } from '../fixtures/external-conversation-fixture.js';
import { pollExternal } from '../fixtures/external-poll.js';
import {
  startOfficialPluginRuntimeFixture,
  type OfficialPluginRuntimeFixture,
} from '../fixtures/official-plugin-runtime.js';

const SLOT = '@topos/plugin-team.member-runtimes';

interface RuntimeActivity {
  readonly key: string;
  readonly entry: Record<string, unknown> & { readonly kind: string };
}

interface LocalRuntime {
  readonly kind: string;
  run(task: Record<string, unknown>): Promise<{ status: string; text: string }>;
}

let plugins: OfficialPluginRuntimeFixture;

/** 历史重放（界面刷新与重开会话都走它）交出的信封。 */
async function historyOf(workspace: WorkspaceContext): Promise<unknown[]> {
  const envelopes: unknown[] = [];
  await replayHistoryInto({
    workspace,
    sessionId: 'leader',
    emit: (envelope) => {
      envelopes.push(envelope);
      return true;
    },
  });
  return envelopes;
}

beforeAll(async () => {
  plugins = await startOfficialPluginRuntimeFixture(
    new Set([
      '@topos/plugin-external-agent',
      '@topos/plugin-subagent',
      '@topos/plugin-team',
      '@topos/plugin-work',
    ]),
  );
});

afterAll(async () => {
  await plugins?.dispose();
});

it('成员的过程只交回派活方并进它的卡；不推给在线客户端，照旧落盘', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-member-trail-'));
  const fixture = mixedSupervisor(createNodeProcessSupervisor());
  const host = new ToposHost({
    home,
    homedir: home,
    env: {},
    processSupervisor: fixture.supervisor,
    pluginContributions: plugins.host.registry,
  });
  installPluginCatalog(host, plugins.host.catalog);
  const pushed: unknown[] = [];
  const listener = (envelope: Parameters<Parameters<ToposHost['onEnvelope']>[0]>[0]) => {
    if ('sessionId' in envelope && envelope.sessionId === 'leader' && envelope.type === 'frame') {
      pushed.push(envelope.frame);
    }
  };
  const stop = host.onEnvelope(listener);
  try {
    await host.createWorkspace('w1', 'w1');
    host.selectWorkspace('w1');
    await host.createSession('leader', 'w1');
    // 像界面那样订着团长那条会话：推给在线客户端的帧都会到这里。
    await host.attach(listener, 'leader');
    await openHostPluginUserScope(host);
    const workspace = await host.workspaceOf('w1');
    const runtime = createPluginExtensionSlotAccess(host.pluginContributions)
      .consumers(SLOT)
      .map((lease) => lease.value() as LocalRuntime)
      .find((one) => one.kind === 'local-cli');
    expect(runtime).toBeDefined();

    const activities: RuntimeActivity[] = [];
    const outcome = await runtime!.run({
      profile: { id: 'p', displayName: 'Claude Code', provider: 'claude', command: 'claude' },
      text: '把 README 读一遍',
      project: workspace.scope.root,
      access: { level: 'read-only' },
      member: '阿岚',
      sessionId: 'leader',
      workspaceId: 'w1',
      signal: new AbortController().signal,
      correlationKey: 'wi-1',
      onActivity: (activity: RuntimeActivity) => activities.push(activity),
    });

    expect(outcome.status).toBe('completed');
    expect(activities.length).toBeGreaterThan(0);
    expect(new Set(activities.map((one) => one.key))).toEqual(new Set(['wi-1']));
    expect(JSON.stringify(activities)).toContain('CLAUDE_REPLY');

    // 团队插件那一层：这些条目并进那位成员的卡，原始条目帧一条都不往下传。
    const cards: AgentEvent[] = [];
    const emit = withMemberCards((event) => cards.push(event), 'leader');
    for (const { entry } of activities) {
      emit(memberActivityFrameOf({ member: '阿岚', workItemId: 'wi-1', entry: entry as never }));
    }
    const last = cards.at(-1) as {
      payload?: { display?: { instance?: { payload?: { trail?: unknown[] } } } };
    };
    expect(last.payload?.display?.instance?.payload?.trail?.length ?? 0).toBeGreaterThan(0);
    expect(JSON.stringify(cards)).not.toContain('member-activity');

    // 转录顶层：外部插件为这次执行呈现的帧一条都没推给在线客户端……
    expect(JSON.stringify(pushed)).not.toContain('CLAUDE_REPLY');
    // ……但照旧落进团长的会话日志，供外部插件自己回读。
    await pollExternal(async () => {
      const records = await openSessionLog({
        store: workspace.events,
        sessionId: 'leader',
      }).records();
      return records.some(
        (record) =>
          record.value.type === 'extension' &&
          record.value.extType === EXTERNAL_PRESENTATION_EVENT &&
          JSON.stringify(record.value).includes('CLAUDE_REPLY'),
      );
    }).toBe(true);

    // 刷新重连：同一段过程不在顶层再回放一次（它已在成员卡里），判据来自日志上封存的事实。
    const refreshed: unknown[] = [];
    await host.attach((envelope) => {
      refreshed.push(envelope);
    }, 'leader');
    refreshed.push(...(await historyOf(workspace)));
    expect(JSON.stringify(refreshed)).not.toContain('CLAUDE_REPLY');
  } finally {
    stop();
    await host.closePluginDataScopes();
    await host.releaseSessionLocks();
    host.dispose();
  }
  // 重开会话（另一个宿主进程读同一份日志）：同一个答案。
  const reopened = new ToposHost({ home, homedir: home, env: {} });
  installPluginCatalog(reopened, plugins.host.catalog);
  try {
    reopened.selectWorkspace('w1');
    const replayed = await historyOf(await reopened.workspaceOf('w1'));
    expect(replayed.length).toBeGreaterThan(0);
    expect(JSON.stringify(replayed)).not.toContain('CLAUDE_REPLY');
  } finally {
    await reopened.releaseSessionLocks();
    reopened.dispose();
    await rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
}, 30000);
