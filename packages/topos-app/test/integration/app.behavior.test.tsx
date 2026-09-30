import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/app/App.js';
import { AppSettings } from '@/app/composition/AppSettings.js';
import { initialState, reduceApp } from '@/app/composition/app-state.js';
import { FORBIDDEN_NAV, PRIMARY_NAV } from '@/app/routing/nav.js';
import { type UiSession } from '@/features/conversation/model/session.js';
import {
  applyFrame,
  emptyTranscript,
  groupTurns,
  visibleRows,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { ComposerWorkspace } from '@/features/conversation/ui/composer/ComposerWorkspace.js';
import { launchpadEntries } from '@/features/skill-catalog/model/launchpad-asset.js';
import { type LibraryRow } from '@/platform/host/contracts/artifact-listings.js';
import { buildPayload, resolveSlash } from '@/shared/lib/slash.js';
import { THEME_ROLES, contrastPair, nextScheme } from '@/shared/theme/theme.js';
import type { ServerFrame } from '@topos/core/protocol';

function frame(partial: object): ServerFrame {
  return {
    v: 1,
    runId: 'r1',
    seq: 1,
    ts: 1,
    ...partial,
  } as ServerFrame;
}

function libraryItem(partial: Partial<LibraryRow> & Pick<LibraryRow, 'id'>): LibraryRow {
  return {
    name: partial.name ?? partial.id,
    kind: 'document',
    status: 'available',
    bytes: 12,
    createdAt: 1,
    mediaType: 'text/plain',
    sessionId: 's1',
    ...partial,
  };
}

function session(partial: Partial<UiSession> & Pick<UiSession, 'sessionId'>): UiSession {
  return {
    workspaceId: 'w',
    phase: 'idle',
    pendingRequests: [],
    ...partial,
  };
}

async function pickLibraryKind(
  user: ReturnType<typeof userEvent.setup>,
  kind: string,
): Promise<void> {
  await user.click(document.querySelector('[data-library-kind-filter] [role="combobox"]')!);
  await user.click(document.querySelector(`[data-kind-option="${kind}"]`)!);
}

afterEach(() => {
  cleanup();
});

async function waitForComposerInput(): Promise<HTMLElement> {
  const started = Date.now();
  while (Date.now() - started <= 5_000) {
    const node = document.querySelector('[data-composer-input]') as HTMLElement | null;
    if (node !== null) {
      return node;
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 10);
    });
  }
  throw new Error('composer input missing');
}

async function typeComposer(user: ReturnType<typeof userEvent.setup>, text: string): Promise<void> {
  const node = await waitForComposerInput();
  node.focus();
  await user.keyboard(text);
}

describe('信息架构', () => {
  it('打开设置后关闭，当前会话标识仍在', async () => {
    const user = userEvent.setup();
    render(
      <App
        initial={{
          ...initialState(),
          currentSessionId: 'sess-a',
          route: 'transcript',
          sessions: [session({ sessionId: 'sess-a' })],
        }}
      />,
    );
    await user.click(document.querySelector('[data-open-settings]')!);
    // 设置页按需加载（`lazy-overlays.tsx`），打开之后要等它加载完。
    await waitFor(() => expect(document.querySelector('[data-overlay="settings"]')).not.toBeNull());
    await user.click(document.querySelector('[data-close-settings]')!);
    expect(document.querySelector('[data-session-id]')?.getAttribute('data-session-id')).toBe(
      'sess-a',
    );
    expect(document.querySelector('[data-overlay="settings"]')).toBeNull();
  });

  /**
   * **「Agent 与技能」这一格撤了**（`topos-agent-ia` 第 4 步）：它下面三块各自搬了家，
   * 技能进「插件」页，Agent 与 Agent 小队进「智能体」页。一个入口下面的三样东西
   * 分别属于另外两个入口时，它自己就不该继续存在。
   */
  it('助理收入设置，一级导航只剩我的文件与插件', () => {
    /*
     * **「我的文件」紧跟「新建任务」**：那两格是同一件事的两头——开一件新的，
     * 和回去找已经有的。插件是配置，天然排在日常工作去处之后。
     */
    expect(PRIMARY_NAV).toEqual(['library', 'catalog']);
    expect((PRIMARY_NAV as readonly string[]).includes('expert-skills')).toBe(false);
    expect((PRIMARY_NAV as readonly string[]).includes('assistants')).toBe(false);
    expect(FORBIDDEN_NAV.some((id) => (PRIMARY_NAV as readonly string[]).includes(id))).toBe(false);
    expect((PRIMARY_NAV as readonly string[]).includes('tasks')).toBe(false);
    expect((PRIMARY_NAV as readonly string[]).includes('assistant')).toBe(false);
    render(<App />);
    expect(document.querySelector('[data-nav="tasks"]')).toBeNull();
    expect(document.querySelector('[data-nav="craft"]')).toBeNull();
    expect(document.querySelector('[data-nav="workspaces"]')).toBeNull();
    expect(document.querySelector('[data-nav="assistant"]')).toBeNull();
    expect(document.querySelector('[data-nav="new"]')).not.toBeNull();
    expect(document.querySelector('[data-new-task]')).not.toBeNull();
    expect(document.querySelector('[data-nav="library"]')).not.toBeNull();
    expect(document.querySelector('[data-nav="expert-skills"]')).toBeNull();
    expect(document.querySelector('[data-nav="catalog"]')).not.toBeNull();
    expect(document.querySelector('[data-nav="assistants"]')).toBeNull();
    expect(document.querySelector('[data-nav="more"]')).toBeNull();
    expect(document.querySelector('[data-nav="workflows"]')).toBeNull();
    expect(document.querySelector('[data-nav="connectors"]')).toBeNull();
    /*
     * **侧栏真按这张表摆**（Wire）。`data-nav="new"` 是「新建任务」那枚，住在导航区
     * 上面一格，不属于这张表——只有它一个例外，逐条列白名单反而遮住漏掉的项。
     */
    expect(
      [...document.querySelectorAll('[data-nav]')]
        .map((one) => one.getAttribute('data-nav'))
        .filter((id) => id !== 'new'),
    ).toEqual([...PRIMARY_NAV]);
  });

  it('侧栏使用明确产品名称且不显示本地用户占位', () => {
    render(<App />);
    expect(document.querySelector('[data-nav="catalog"]')?.textContent).toContain('插件');
    expect(document.querySelector('[data-nav-route="automation"]')).toBeNull();
    expect(document.querySelector('[data-local-user]')).toBeNull();
  });

  it('斜杠列出全部技能和专家，不按工作区裁剪', async () => {
    const user = userEvent.setup();
    render(
      <App
        initial={{ ...initialState(), workspaceId: 'w1', route: 'launchpad' }}
        assets={[
          { kind: 'skill', id: 's-w1', workspaceId: 'w1' },
          { kind: 'skill', id: 's-w2', workspaceId: 'w2' },
          { kind: 'expert', id: 'e-w1', workspaceId: 'w1' },
        ]}
      />,
    );
    await typeComposer(user, '/');
    expect(document.querySelector('[data-asset-id="s-w1"]')).not.toBeNull();
    expect(document.querySelector('[data-asset-id="s-w2"]')).not.toBeNull();
    expect(document.querySelector('[data-slash-menu] [data-asset-id="e-w1"]')).not.toBeNull();
    expect(document.querySelector('[data-slash-section="skills"]')).not.toBeNull();
    expect(document.querySelector('[data-slash-section="experts"]')).not.toBeNull();
    expect(document.querySelector('[data-slash-section="commands"]')).toBeNull();
    expect(document.querySelector('[data-slash-command]')).toBeNull();
  });

  it('加号打开技能目录，可搜索，管理技能进「插件」页的技能档', async () => {
    const user = userEvent.setup();
    render(
      <App
        initial={{ ...initialState(), workspaceId: 'w1', route: 'launchpad' }}
        assets={[
          { kind: 'skill', id: 'alpha', workspaceId: 'w1', summary: 'alpha-doc' },
          { kind: 'skill', id: 'beta', workspaceId: 'w2' },
        ]}
      />,
    );
    await user.click(document.querySelector('[data-skill-toggle]')!);
    expect(document.querySelector('[data-plus-menu] [data-plus-item="skill"]')).not.toBeNull();
    // 专家与团队两档已撤（不再由用户在发消息前手工挑）；`+` 里只剩技能。
    expect(document.querySelector('[data-plus-menu] [data-plus-item="expert"]')).toBeNull();
    expect(document.querySelector('[data-plus-menu] [data-plus-item="team"]')).toBeNull();
    expect(document.querySelector('[data-plus-item="files"]')).toBeNull();
    expect(document.querySelector('[data-plus-item="mode"]')).toBeNull();
    expect(document.querySelector('[data-plus-item="connectors"]')).toBeNull();
    await user.click(document.querySelector('[data-plus-item="skill"]')!);
    expect(document.querySelector('[data-skill-menu] [data-asset-id="alpha"]')).not.toBeNull();
    expect(document.querySelector('[data-skill-menu] [data-asset-id="beta"]')).not.toBeNull();
    expect(document.querySelector('[data-skill-menu] [data-skill-summary]')).not.toBeNull();
    await user.type(document.querySelector('[data-skill-search]')!, 'bet');
    expect(document.querySelector('[data-skill-menu] [data-asset-id="alpha"]')).toBeNull();
    expect(document.querySelector('[data-skill-menu] [data-asset-id="beta"]')).not.toBeNull();
    await user.click(document.querySelector('[data-skill-manage]')!);
    // 这一页按路由懒加载（`lazy-routes.tsx` / `LazyLibraryPane`），先等它出现。
    await waitFor(() => expect(document.querySelector('[data-view="plugins"]')).not.toBeNull());
    // **落在技能那一档**：落在一页能力开关上的话，用户读完仍然不知道技能在哪。
    expect(
      document
        .querySelector('[data-tab="skills"]')
        ?.closest('[role="tab"]')
        ?.getAttribute('aria-selected'),
    ).toBe('true');
  });

  it('输入卡内可选模型，配置自定义模型打开设置', async () => {
    const user = userEvent.setup();
    render(
      <App
        initial={{ ...initialState(), route: 'launchpad' }}
        models={[
          {
            id: 'm1',
            channelId: 'c1',
            channelDisplayName: '本地渠道',
            displayName: 'one',
            remoteModelId: 'a',
            purpose: 'chat',
            inputModalities: ['text'],
            outputModalities: ['text'],
            defaults: { purpose: 'chat' },
            references: [],
          },
          {
            id: 'm4',
            channelId: 'c2',
            channelDisplayName: '云端渠道',
            displayName: 'other-channel',
            remoteModelId: 'c',
            purpose: 'chat',
            inputModalities: ['text'],
            outputModalities: ['text'],
            defaults: { purpose: 'chat' },
            references: [],
          },
          {
            id: 'm2',
            channelId: 'c1',
            channelDisplayName: '本地渠道',
            displayName: 'two',
            remoteModelId: 'b',
            purpose: 'chat',
            inputModalities: ['text'],
            outputModalities: ['text'],
            defaults: { purpose: 'chat' },
            references: [],
          },
          {
            id: 'm3',
            channelId: 'c1',
            channelDisplayName: '本地渠道',
            displayName: 'embedding',
            remoteModelId: 'embedding',
            purpose: 'embedding',
            inputModalities: ['text'],
            outputModalities: ['text'],
            defaults: { purpose: 'embedding', dimensions: 768 },
            references: [],
          },
          {
            id: 'm5',
            channelId: 'c2',
            channelDisplayName: '云端渠道',
            displayName: 'missing-credential',
            remoteModelId: 'd',
            purpose: 'chat',
            inputModalities: ['text'],
            outputModalities: ['text'],
            defaults: { purpose: 'chat' },
            references: [],
            available: false,
          },
        ]}
        currentModelId="m1"
      />,
    );
    const trigger = document.querySelector('[data-composer-model]');
    expect(trigger).not.toBeNull();
    await user.click(trigger!);
    const menu = document.querySelector('[data-model-menu]');
    expect(menu).not.toBeNull();
    expect(menu?.querySelector('[data-model-option="m1"]')).not.toBeNull();
    expect(menu?.querySelector('[data-model-option="m2"]')).not.toBeNull();
    expect(menu?.querySelector('[data-model-option="m3"]')).toBeNull();
    expect(menu?.querySelector('[data-model-option="m5"]')).toBeNull();
    expect(menu?.querySelectorAll('[data-model-channel-group]')).toHaveLength(2);
    expect(
      menu?.querySelector('[data-model-channel-group="c1"] [data-model-option="m2"]'),
    ).not.toBeNull();
    expect(
      menu?.querySelector('[data-model-current="true"]')?.getAttribute('data-model-option'),
    ).toBe('m1');
    await user.click(document.querySelector('[data-model-option="m2"]')!);
    expect(document.querySelector('[data-composer-model]')?.getAttribute('data-model-id')).toBe(
      'm2',
    );
    await user.click(document.querySelector('[data-composer-model]')!);
    await user.click(document.querySelector('[data-model-configure]')!);
    expect(document.querySelector('[data-overlay="settings"]')).not.toBeNull();
  });

  it('迁移后的待分类默认模型显示当前别名，但不进入可重新选择的候选列表', async () => {
    const user = userEvent.setup();
    render(
      <App
        initial={{ ...initialState(), route: 'launchpad' }}
        models={[
          {
            id: 'legacy',
            channelId: 'legacy-channel',
            channelDisplayName: '迁移渠道',
            displayName: '旧默认模型',
            remoteModelId: 'legacy-model',
            purpose: 'unclassified',
            inputModalities: ['text'],
            outputModalities: ['text'],
            defaults: { purpose: 'unclassified' },
            references: ['默认对话模型'],
          },
        ]}
        currentModelId="legacy"
      />,
    );

    const trigger = document.querySelector('[data-composer-model]');
    expect(trigger?.getAttribute('data-model-id')).toBe('legacy');
    expect(trigger?.textContent).toContain('旧默认模型');
    await user.click(trigger!);
    expect(document.querySelector('[data-model-option="legacy"]')).toBeNull();
  });

  it('启动台在未发第一句时不是空对话线程，入口只来自当前工作区', async () => {
    const user = userEvent.setup();
    render(
      <App
        initial={{ ...initialState(), workspaceId: 'w1', route: 'launchpad' }}
        assets={[
          { kind: 'skill', id: 's-w1', workspaceId: 'w1' },
          { kind: 'expert', id: 'e-other', workspaceId: 'w2' },
        ]}
      />,
    );
    expect(document.querySelector('[data-empty-thread="false"]')).not.toBeNull();
    expect(document.querySelector('[data-industry]')).toBeNull();
    await typeComposer(user, '/');
    expect(document.querySelector('[data-asset-id="s-w1"]')).not.toBeNull();
    expect(document.querySelector('[data-slash-menu] [data-asset-id="e-other"]')).not.toBeNull();
    expect(launchpadEntries([{ kind: 'skill', id: 'x', workspaceId: 'w2' }], 'w1')).toEqual([]);
  });

  it('切主题后对比角色仍存在', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(document.querySelector('[data-open-settings]')!);
    const before = document.querySelector('[data-scheme]')?.getAttribute('data-scheme');
    /*
     * 外观页此前是一颗「切到暗色」的按钮，现在是**浅色 / 深色两张预览卡**，点哪张就是哪档。
     * 断言跟着挪到那张卡上——问的仍是同一件事（换档之后对比角色还在），而且比从前更准：
     * 「点一下就翻面」的按钮换成了直接指定，用例不再依赖当前处在哪一档。
     */
    await user.click(document.querySelector('[data-scheme-option="dark"]')!);
    const after = document.querySelector('[data-scheme]')?.getAttribute('data-scheme');
    expect([
      before,
      after,
      contrastPair('dark').foreground,
      THEME_ROLES.includes('foreground'),
    ]).toEqual(['light', nextScheme('light'), 'foreground', true]);
  });
});

describe('转录', () => {
  it('两工具交错进度按 callId 分组', () => {
    let state = emptyTranscript();
    const startedA = frame({
      kind: 'event',
      seq: 1,
      event: { type: 'tool.started', callId: 'a', name: 'Write' },
    });
    const startedB = frame({
      kind: 'event',
      seq: 2,
      event: { type: 'tool.started', callId: 'b', name: 'Read' },
    });
    const progressA = frame({
      kind: 'event',
      seq: 3,
      event: { type: 'tool.progress', callId: 'a', text: 'a1' },
    });
    const progressB = frame({
      kind: 'event',
      seq: 4,
      event: { type: 'tool.progress', callId: 'b', text: 'b1' },
    });
    state = applyFrame(
      applyFrame(applyFrame(applyFrame(state, startedA), startedB), progressA),
      progressB,
    );
    expect(state.rows.map((row) => row.callId)).toEqual(['a', 'b']);
  });

  it('未知事件类型降级通用行且后续已知事件继续', () => {
    let state = emptyTranscript();
    state = applyFrame(
      state,
      frame({ kind: 'event', seq: 1, event: { type: 'future.unknown' as never } }),
    );
    state = applyFrame(
      state,
      frame({
        kind: 'event',
        seq: 2,
        event: { type: 'message.delta', text: 'hi', channel: 'answer' },
      }),
    );
    expect([state.rows[0]?.kind, state.rows[1]?.kind, state.rows.length]).toEqual([
      'unknown',
      'text',
      2,
    ]);
  });

  it('message.end 后该段冻结，后续 delta 不再改写', () => {
    let state = emptyTranscript();
    state = applyFrame(
      state,
      frame({
        kind: 'event',
        seq: 1,
        event: { type: 'message.delta', text: 'one', channel: 'answer' },
      }),
    );
    state = applyFrame(
      state,
      frame({ kind: 'event', seq: 2, event: { type: 'message.end', channel: 'answer' } }),
    );
    state = applyFrame(
      state,
      frame({
        kind: 'event',
        seq: 3,
        event: { type: 'message.delta', text: 'two', channel: 'answer' },
      }),
    );
    const texts = state.rows
      .filter((row) => row.kind === 'text')
      .map((row) => [row.text, row.frozen]);
    expect(texts).toEqual([
      ['one', true],
      ['two', false],
    ]);
  });

  it('思考通道单独成行，不并进回答', () => {
    let state = emptyTranscript();
    state = applyFrame(
      state,
      frame({
        kind: 'event',
        seq: 1,
        event: { type: 'message.delta', text: 'plan', channel: 'reasoning' },
      }),
    );
    state = applyFrame(
      state,
      frame({ kind: 'event', seq: 2, event: { type: 'message.end', channel: 'reasoning' } }),
    );
    state = applyFrame(
      state,
      frame({
        kind: 'event',
        seq: 3,
        event: { type: 'message.delta', text: 'done', channel: 'answer' },
      }),
    );
    expect(state.rows.map((row) => [row.kind, row.text, row.frozen])).toEqual([
      ['think', 'plan', true],
      ['text', 'done', false],
    ]);
  });

  it('工作项增量画成 task 行，子代理开始画成 subagent 行', () => {
    let state = emptyTranscript();
    state = applyFrame(
      state,
      frame({
        kind: 'event',
        seq: 1,
        event: {
          type: 'work.delta',
          added: [
            {
              id: 't1',
              title: '注册插件',
              status: 'in_progress',
              scope: 'session',
              assignee: 'self',
            },
          ],
        },
      }),
    );
    state = applyFrame(
      state,
      frame({
        kind: 'event',
        seq: 2,
        event: {
          type: 'subagent.started',
          id: 'sa-1',
          expert: 'researcher',
          mode: 'one-shot',
          task: 'inspect',
        },
      }),
    );
    expect(state.rows.map((row) => [row.kind, row.id, row.preview, row.status])).toEqual([
      ['task', 'task-t1', '注册插件', 'in_progress'],
      ['subagent', 'subagent-sa-1', 'inspect', 'running'],
    ]);
    expect(state.rows.find((row) => row.id === 'subagent-sa-1')?.name).toBe('researcher');
  });

  it('重复 seq 不第二次呈现', () => {
    const first = frame({
      kind: 'event',
      seq: 8,
      event: { type: 'notice', level: 'info', message: 'x' },
    });
    const once = applyFrame(emptyTranscript(), first);
    const twice = applyFrame(once, first);
    expect(twice.rows).toHaveLength(once.rows.length);
  });

  it('工具正文默认只有预览，状态体积不随全文涨', () => {
    const huge = 'x'.repeat(5000);
    const state = applyFrame(
      emptyTranscript(),
      frame({ kind: 'event', seq: 1, event: { type: 'tool.progress', callId: 'c', text: huge } }),
    );
    expect([state.rows[0]?.preview?.length ?? 0, JSON.stringify(state).includes(huge)]).toEqual([
      200,
      false,
    ]);
  });

  it('虚拟列表只挂载窗口内的行', () => {
    const rows = Array.from({ length: 40 }, (_, index) => ({
      id: `r${index}`,
      kind: 'notice' as const,
      frozen: true,
      seq: index + 1,
    }));
    expect(visibleRows(rows, 10, 5).map((row) => row.id)).toEqual([
      'r10',
      'r11',
      'r12',
      'r13',
      'r14',
    ]);
  });

  it('连续非用户行收成一个助理块，用户行单独成块', () => {
    const rows = [
      { id: 'u', kind: 'text' as const, frozen: true, seq: 1, role: 'user' as const, text: 'q' },
      { id: 't', kind: 'tool' as const, frozen: false, seq: 2, callId: 'c', preview: 'Read' },
      { id: 'a', kind: 'text' as const, frozen: false, seq: 3, text: '**ok**' },
    ];
    const blocks = groupTurns(rows);
    expect(blocks.map((block) => block.kind)).toEqual(['user', 'assistant']);
    expect(blocks[1]?.kind === 'assistant' ? blocks[1].rows.map((row) => row.id) : []).toEqual([
      't',
      'a',
    ]);
  });
});

describe('转录呈现', () => {
  it('用户右气泡无头像无复制，助理有头像栏，复制在动作行，正文不进卡片', () => {
    render(
      <App
        initial={{ ...initialState(), route: 'transcript', currentSessionId: 'a' }}
        transcript={{
          lastSeq: 2,
          seen: new Set<string>(),
          rows: [
            {
              id: 'u',
              kind: 'text',
              frozen: true,
              seq: 1,
              role: 'user',
              text: 'hi',
              preview: 'hi',
            },
            { id: 'a', kind: 'text', frozen: true, seq: 2, text: 'yo' },
          ],
        }}
      />,
    );
    expect(document.querySelector('[data-role="user"] [data-assistant-avatar]')).toBeNull();
    expect(document.querySelector('[data-role="user"] [data-copy-row]')).toBeNull();
    expect(document.querySelector('[data-assistant-head]')).not.toBeNull();
    expect(
      document.querySelector('[data-assistant-avatar] [data-brand-avatar="true"]'),
    ).not.toBeNull();
    const productAvatars = document.querySelectorAll(
      '[data-assistant-avatar] img[data-product-avatar-theme]',
    );
    expect(productAvatars).toHaveLength(2);
    expect(
      document
        .querySelector('[data-assistant-avatar] img[data-product-avatar-theme="light"]')
        ?.getAttribute('src'),
    ).toContain('xiaoda-product-avatar.png');
    expect(
      document
        .querySelector('[data-assistant-avatar] img[data-product-avatar-theme="dark"]')
        ?.getAttribute('src'),
    ).toContain('xiaoda-product-avatar-dark.png');
    expect(
      document.querySelector('[data-role="assistant"] [data-row-actions] [data-copy-row]'),
    ).not.toBeNull();
    expect(document.querySelector('[data-assistant-card]')).toBeNull();
    expect(document.querySelector('[data-role="assistant"] [data-md]')).not.toBeNull();
  });

  it('助理正文解析 markdown，未冻结走流式', () => {
    render(
      <App
        initial={{ ...initialState(), route: 'transcript', currentSessionId: 'a' }}
        transcript={{
          lastSeq: 1,
          seen: new Set<string>(),
          rows: [{ id: 'a', kind: 'text', frozen: false, seq: 1, text: '**ok**' }],
        }}
      />,
    );
    const live = document.querySelector('[data-md="true"][data-stream="live"]');
    expect(live).not.toBeNull();
    expect(live?.querySelector('[data-streamdown="strong"]')).not.toBeNull();
  });

  it('markdown 表格落成 table，落在无气泡正文里', () => {
    render(
      <App
        initial={{ ...initialState(), route: 'transcript', currentSessionId: 'a' }}
        transcript={{
          lastSeq: 1,
          seen: new Set<string>(),
          rows: [
            {
              id: 'a',
              kind: 'text',
              frozen: true,
              seq: 1,
              text: '| 路径 | 说明 |\n| --- | --- |\n| a | b |',
            },
          ],
        }}
      />,
    );
    const table = document.querySelector('[data-role="assistant"] [data-md] table');
    expect(table).not.toBeNull();
    expect(document.querySelector('[data-assistant-card]')).toBeNull();
    expect(table?.querySelectorAll('th').length).toBeGreaterThan(0);
    expect(table?.querySelectorAll('td').length).toBeGreaterThan(0);
  });

  it('空的 run/notice 行不画成占位条', () => {
    render(
      <App
        initial={{ ...initialState(), route: 'transcript', currentSessionId: 'a' }}
        transcript={{
          lastSeq: 3,
          seen: new Set<string>(),
          rows: [
            { id: 'n1', kind: 'notice', frozen: true, seq: 1 },
            { id: 'a', kind: 'text', frozen: true, seq: 2, text: 'done' },
            { id: 'n2', kind: 'unknown', frozen: true, seq: 3 },
          ],
        }}
      />,
    );
    expect(document.querySelector('[data-row="notice"]')).toBeNull();
    expect(document.querySelector('[data-row="unknown"]')).toBeNull();
    expect(document.querySelector('[data-md]')).not.toBeNull();
  });

  it('用户发出技能后气泡变成胶囊，不是纯文本斜杠', async () => {
    render(
      <App
        initial={{ ...initialState(), route: 'transcript', currentSessionId: 'a' }}
        transcript={{
          lastSeq: 1,
          seen: new Set<string>(),
          rows: [
            {
              id: 'u',
              kind: 'text',
              frozen: true,
              seq: 1,
              role: 'user',
              text: '/slide-generator-skill 生成幻灯片',
              preview: '/slide-generator-skill 生成幻灯片',
            },
          ],
        }}
      />,
    );
    await waitFor(() => {
      expect(
        document.querySelector(
          '[data-role="user"] [data-mention-kind="skill"][data-mention-id="slide-generator-skill"]',
        ),
      ).not.toBeNull();
    });
  });

  it('对话末尾不再追加会话级产物汇总', () => {
    render(
      <App
        initial={{
          ...initialState(),
          route: 'transcript',
          currentSessionId: 'a',
          sessions: [session({ sessionId: 'a' })],
        }}
        transcript={{
          lastSeq: 1,
          seen: new Set<string>(),
          rows: [{ id: 'a', kind: 'text', frozen: true, seq: 1, text: 'done' }],
        }}
        library={[
          libraryItem({ id: 'f1', name: '工作汇报.pptx', bytes: 215450, sessionId: 'a' }),
          libraryItem({ id: 'f2', name: 'other.md', sessionId: 'b' }),
        ]}
      />,
    );
    expect(document.querySelector('[data-artifact-all]')).toBeNull();
  });

  it('过程行有则进正文，没有就不占位', () => {
    const { unmount } = render(
      <App
        initial={{ ...initialState(), route: 'transcript', currentSessionId: 'a' }}
        transcript={{
          lastSeq: 4,
          seen: new Set<string>(),
          rows: [
            { id: 'th', kind: 'think', frozen: true, seq: 1, text: 'plan first' },
            {
              id: 't',
              kind: 'tool',
              frozen: true,
              seq: 2,
              callId: 'c',
              name: 'Read',
              preview: 'Read · path',
            },
            {
              id: 'task',
              kind: 'task',
              frozen: false,
              seq: 3,
              preview: '注册插件',
              status: 'in_progress',
              focused: true,
            },
            {
              id: 'sa',
              kind: 'subagent',
              frozen: false,
              seq: 4,
              name: 'researcher',
              preview: 'inspect',
              status: 'running',
            },
          ],
        }}
      />,
    );
    expect(document.querySelector('[data-assistant-body] [data-row="think"]')).not.toBeNull();
    expect(document.querySelector('[data-assistant-body] [data-row="tool"]')).not.toBeNull();
    expect(document.querySelector('[data-assistant-body] [data-row="task"]')).not.toBeNull();
    expect(document.querySelector('[data-assistant-body] [data-row="subagent"]')).not.toBeNull();
    expect(
      document.querySelector('[data-assistant-body] [data-row="task"][data-work-focus="true"]'),
    ).not.toBeNull();
    unmount();
    render(
      <App
        initial={{ ...initialState(), route: 'transcript', currentSessionId: 'a' }}
        transcript={{
          lastSeq: 1,
          seen: new Set<string>(),
          rows: [{ id: 'a', kind: 'text', frozen: true, seq: 1, text: 'yo' }],
        }}
      />,
    );
    expect(document.querySelector('[data-row="think"]')).toBeNull();
    expect(document.querySelector('[data-row="tool"]')).toBeNull();
    expect(document.querySelector('[data-row="task"]')).toBeNull();
    expect(document.querySelector('[data-row="subagent"]')).toBeNull();
    expect(document.querySelector('[data-work-focus="true"]')).toBeNull();
  });
});

describe('输入条、斜杠与审批', () => {
  it('composer 发送携带 workspaceId + sandboxMode', () => {
    const payload = buildPayload({ workspaceId: 'w', sandboxMode: 'read-only', text: 'x' });
    expect([payload.workspaceId, payload.sandboxMode]).toEqual(['w', 'read-only']);
  });

  it('/help 当作普通输入发出去，不再拦成空命令', () => {
    const sent: { text: string }[] = [];
    render(<App onSend={(payload) => sent.push(payload)} />);
    const form = document.querySelector('form') as HTMLFormElement;
    const input = document.querySelector('[name="text"]') as HTMLInputElement;
    input.value = '/help';
    fireEvent.submit(form);
    // 命令表现在是必填的（缺省值是个陷阱，见 `slash.ts`）：一张空表就是"没装插件"。
    expect(resolveSlash('/help', []).kind).toBe('unregistered');
    expect(form.dataset.receipt).toBeUndefined();
    expect(sent.map((item) => item.text)).toEqual(['/help']);
  });

  it('两会话同时未决许可时允许 A 只放行 A；徽章打开的是对应会话', () => {
    const permission = {
      type: 'permission' as const,
      violation: {
        kind: 'path.outside' as const,
        path: '/x',
        workspaceRoot: '/w',
        access: 'write' as const,
      },
    };
    const pendingA = session({
      sessionId: 'a',
      phase: 'needs-input',
      pendingRequests: [{ id: 'pa', request: permission }],
    });
    const pendingB = session({
      sessionId: 'b',
      phase: 'needs-input',
      pendingRequests: [{ id: 'pb', request: permission }],
    });
    const { container } = render(
      <App
        initial={{
          ...initialState(),
          currentSessionId: 'a',
          route: 'transcript',
          sessions: [pendingA, pendingB],
        }}
        transcript={applyFrame(
          emptyTranscript(),
          frame({ kind: 'request', id: 'pa', request: permission }),
        )}
      />,
    );
    expect(container.querySelector('[data-session="b"]')?.getAttribute('data-needs-input')).toBe(
      'true',
    );
    expect(container.querySelector('[data-session-id]')?.getAttribute('data-session-id')).toBe('a');
    expect(container.querySelector('[data-request="pa"]')).not.toBeNull();
    expect(
      reduceApp(
        {
          ...initialState(),
          currentSessionId: 'a',
          sessions: [pendingA, pendingB],
        },
        { type: 'answer', requestId: 'pa' },
      ).sessions.map((item) => item.pendingRequests.length),
    ).toEqual([0, 1]);
  });
});

describe('资料库与连接器', () => {
  it('资料库列表能区分已清理与可用，已清理不可取回', async () => {
    render(
      <App
        initial={{ ...initialState(), route: 'library' }}
        library={[
          libraryItem({
            id: 'ok',
            name: 'notes.md',
            status: 'available',
            kind: 'document',
            mediaType: 'text/markdown',
          }),
          libraryItem({
            id: 'gone',
            name: 'old.bin',
            status: 'cleaned',
            kind: 'other',
            mediaType: 'application/octet-stream',
          }),
        ]}
      />,
    );
    // 这一页按路由懒加载（`lazy-routes.tsx` / `LazyLibraryPane`），先等它出现。
    await waitFor(() => expect(document.querySelector('[data-library-id="gone"]')).not.toBeNull());
    expect(document.querySelector('[data-library-id="gone"]')?.getAttribute('data-retrieve')).toBe(
      'blocked',
    );
    expect(
      document.querySelector('[data-library-id="ok"]')?.getAttribute('data-library-status'),
    ).toBe('available');
    expect(document.querySelector('[data-library-cloud]')).toBeNull();
  });

  it('连接器没有远程目录或购买入口', () => {
    render(<App initial={{ ...initialState(), route: 'connectors' }} />);
    expect(document.querySelector('[data-remote-catalog="false"]')).not.toBeNull();
    expect(document.querySelector('[data-store="false"]')).not.toBeNull();
    expect(
      document.querySelector('[data-tab="plugins"]')?.getAttribute('data-audit-before-enable'),
    ).toBe('true');
  });

  it('资料库扁表可按类型和名称收窄', async () => {
    const user = userEvent.setup();
    render(
      <App
        initial={{ ...initialState(), route: 'library' }}
        library={[
          libraryItem({
            id: 'a',
            name: 'chart.svg',
            kind: 'image',
            mediaType: 'image/svg+xml',
            sessionId: 's1',
          }),
          libraryItem({
            id: 'b',
            name: 'notes.md',
            kind: 'document',
            mediaType: 'text/markdown',
            sessionId: 's2',
          }),
        ]}
      />,
    );
    // 这一页按路由懒加载（`lazy-routes.tsx` / `LazyLibraryPane`），先等它出现。
    await waitFor(() => expect(document.querySelector('[data-library-id="a"]')).not.toBeNull());
    expect(document.querySelector('[data-library-group]')).toBeNull();
    expect(document.querySelector('[data-library-id="b"]')).not.toBeNull();
    await pickLibraryKind(user, 'image');
    expect(document.querySelector('[data-library-id="a"]')).not.toBeNull();
    expect(document.querySelector('[data-library-id="b"]')).toBeNull();
    await pickLibraryKind(user, '');
    await user.type(document.querySelector('[data-library-search]')!, 'notes');
    expect(document.querySelector('[data-library-id="b"]')).not.toBeNull();
    expect(document.querySelector('[data-library-id="a"]')).toBeNull();
  });

  it('点可用项打开预览，已清理项不取回', async () => {
    const user = userEvent.setup();
    const retrieved: string[] = [];
    render(
      <App
        initial={{ ...initialState(), route: 'library' }}
        library={[
          libraryItem({ id: 'txt', name: 'readme.md', mediaType: 'text/markdown', bytes: 5 }),
          libraryItem({ id: 'gone', name: 'old.bin', status: 'cleaned' }),
        ]}
        onRetrieve={async (id) => {
          retrieved.push(id);
          return { mediaType: 'text/markdown', bytes: 'aGVsbG8=' };
        }}
      />,
    );
    // 这一页按路由懒加载（`lazy-routes.tsx` / `LazyLibraryPane`），先等它出现。
    await waitFor(() => expect(document.querySelector('[data-library-id="gone"]')).not.toBeNull());
    await user.click(document.querySelector('[data-library-id="gone"]')!);
    expect(retrieved).toEqual([]);
    expect(document.querySelector('[data-preview-overlay]')).toBeNull();
    await user.click(document.querySelector('[data-library-id="txt"]')!);
    expect(retrieved).toEqual(['txt']);
    expect(
      document.querySelector('[data-preview-overlay]')?.getAttribute('data-preview-mode'),
    ).toBe('markdown');
  });
});

describe('壳布局', () => {
  it('点任务行切到该会话转录，不开空的任务主列', async () => {
    const user = userEvent.setup();
    render(
      <App
        initial={{
          ...initialState(),
          currentSessionId: 'a',
          route: 'launchpad',
          sessions: [
            session({ sessionId: 'a' }),
            session({ sessionId: 'b', phase: 'needs-input' }),
          ],
        }}
      />,
    );
    await user.click(document.querySelector('[data-session="b"]')!);
    expect(document.querySelector('[data-main]')?.getAttribute('data-main')).toBe('transcript');
    expect(document.querySelector('[data-session-id]')?.getAttribute('data-session-id')).toBe('b');
    expect(document.querySelector('[data-view="tasks"]')).toBeNull();
    expect(document.querySelector('[data-session="b"]')?.getAttribute('data-needs-input')).toBe(
      'true',
    );
  });

  it('对话页工作栏中间是当前会话标题，没有模型名', () => {
    render(
      <App
        initial={{
          ...initialState(),
          currentSessionId: 's1',
          route: 'transcript',
          sessions: [session({ sessionId: 's1', preview: '第一问' })],
        }}
      />,
    );
    expect(document.querySelector('[data-workbar-model]')).toBeNull();
    expect(document.querySelector('[data-workbar-thread]')?.getAttribute('data-session-id')).toBe(
      's1',
    );
    expect(document.querySelector('[data-workbar-thread]')?.getAttribute('data-thread-title')).toBe(
      '第一问',
    );
  });

  it('侧栏列出本地工作区，点标题即可选用', async () => {
    const user = userEvent.setup();
    render(
      <App
        initial={{ ...initialState(), workspaceId: 'w1' }}
        workspaces={[
          { id: 'w1', name: 'one' },
          { id: 'w2', name: 'two' },
        ]}
      />,
    );
    expect(
      document.querySelector('[data-workspace-group="w1"]')?.getAttribute('data-current'),
    ).toBe('true');
    await user.click(document.querySelector('[data-select-workspace="w2"]')!);
    expect(
      document.querySelector('[data-workspace-group="w2"]')?.getAttribute('data-current'),
    ).toBe('true');
    expect(document.querySelector('[data-view="workspaces"]')).toBeNull();
  });

  it('任务超过 8 条出现查看更多', async () => {
    const user = userEvent.setup();
    render(
      <App
        initial={{
          ...initialState(),
          sessions: Array.from({ length: 9 }, (_, index) => session({ sessionId: `s${index}` })),
        }}
      />,
    );
    expect(document.querySelectorAll('[data-session]')).toHaveLength(8);
    await user.click(document.querySelector('[data-session-more]')!);
    expect(document.querySelectorAll('[data-session]')).toHaveLength(9);
  });

  it('折栏后任务与空间列表不再挂在左栏', async () => {
    const user = userEvent.setup();
    render(
      <App
        initial={{
          ...initialState(),
          workspaceId: 'w1',
          sessions: [session({ sessionId: 'a' })],
        }}
      />,
    );
    await user.click(document.querySelector('[data-collapse-sidebar]')!);
    expect(document.querySelector('[data-shell]')?.getAttribute('data-sidebar-collapsed')).toBe(
      'true',
    );
    expect(document.querySelector('[data-sidebar]')).toBeNull();
    expect(document.querySelector('[data-session]')).toBeNull();
    expect(document.querySelector('[data-space]')).toBeNull();
  });

  /*
   * 零宽关闭态会卸载整棵侧栏；新建任务迁到窗口标题栏，其余导航随侧栏一并关闭。
   * 这里钉的是用户仍有明确的恢复路径和核心入口，不依赖 Ant Design 的内部类名。
   */
  it('折栏后侧栏卸载，标题栏保留恢复与新建入口', async () => {
    const user = userEvent.setup();
    render(<App />);
    expect(document.querySelector('[data-brand-lockup]')).not.toBeNull();
    expect(document.querySelector('[data-local-user]')).toBeNull();
    await user.click(document.querySelector('[data-collapse-sidebar]')!);
    expect(document.querySelector('[data-shell]')?.getAttribute('data-sidebar-collapsed')).toBe(
      'true',
    );
    expect(document.querySelector('[data-sidebar]')).toBeNull();
    expect(document.querySelector('[data-brand-lockup]')).toBeNull();
    expect(document.querySelector('[data-local-user]')).toBeNull();
    expect(document.querySelector('[data-titlebar-new-task]')?.getAttribute('aria-label')).toBe(
      '新建任务',
    );
    expect(document.querySelector('[data-collapse-sidebar]')?.getAttribute('aria-label')).toBe(
      '展开侧边栏',
    );
  });

  it('资料库是一级导航，点开进资料库', async () => {
    const user = userEvent.setup();
    render(<App />);
    expect(document.querySelector('[data-nav="more"]')).toBeNull();
    await user.click(document.querySelector('[data-nav="library"]')!);
    expect(document.querySelector('[data-main]')?.getAttribute('data-main')).toBe('library');
    expect(document.querySelector('[data-view="library"]')).not.toBeNull();
  });

  it('插件是一级导航，点开进连接器页', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(document.querySelector('[data-nav="catalog"]')!);
    expect(document.querySelector('[data-main]')?.getAttribute('data-main')).toBe('connectors');
    expect(document.querySelector('[data-view="plugins"]')).not.toBeNull();
  });

  /**
   * **「Agent 与技能」这个一级入口撤了**（`topos-agent-ia` 第 4 步）：它下面三块
   * 各自搬了家。断言因此是反向的——那一格不许再出现在侧栏上。
   */
  it('「Agent 与技能」一级入口整个不出现', () => {
    render(<App />);

    expect(document.querySelector('[data-nav="expert-skills"]')).toBeNull();
  });

  /**
   * **从一级导航进来停在「插件」档，从「管理技能」那条路进来停在「技能」档。**
   *
   * 两条路进的是同一页（`topos-agent-ia` 第 4 步把「Agent 与技能」并了进来），
   * 而停在哪一档不一样：一级导航那一下要看的是能力与授权，「管理技能」那一下
   * 要看的是技能。**不这么分的话，那条「管理技能」点下去落在一页开关上**。
   */
  it('插件页缺省停在插件档，走技能路由时停在技能档', () => {
    const first = render(<App initial={{ ...initialState(), route: 'connectors' }} />);
    expect(
      document
        .querySelector('[data-tab="plugins"]')
        ?.closest('[role="tab"]')
        ?.getAttribute('aria-selected'),
    ).toBe('true');
    first.unmount();

    render(<App initial={{ ...initialState(), route: 'skills' }} />);
    expect(
      document
        .querySelector('[data-tab="skills"]')
        ?.closest('[role="tab"]')
        ?.getAttribute('aria-selected'),
    ).toBe('true');
  });

  it('设置浮层左栏可切到模型页，关后会话仍在', async () => {
    const user = userEvent.setup();
    render(
      <App
        initial={{
          ...initialState(),
          currentSessionId: 'sess-a',
          route: 'transcript',
          sessions: [session({ sessionId: 'sess-a' })],
        }}
      />,
    );
    await user.click(document.querySelector('[data-open-settings]')!);
    expect(document.querySelector('[data-settings-pane="appearance"]')).not.toBeNull();
    await user.click(document.querySelector('[data-settings-pane="model"]')!);
    expect(document.querySelector('[data-model-id]')).not.toBeNull();
    await user.click(document.querySelector('[data-close-settings]')!);
    expect(document.querySelector('[data-session-id]')?.getAttribute('data-session-id')).toBe(
      'sess-a',
    );
  });

  it('设置模型页不把档案名和宿主错误挂在保存钮下', async () => {
    const user = userEvent.setup();
    render(
      <AppSettings
        scheme="light"
        dispatch={() => undefined}
        lastError="未知方法 desktop.settings"
        onModelAction={async () => ({})}
        modelChannels={[
          {
            id: 'c1',
            displayName: '本地渠道',
            protocol: 'openai-compatible',
            baseUrl: 'http://127.0.0.1:11434/v1',
            auth: 'none',
            apiKeySet: false,
          },
        ]}
        models={[
          {
            id: 'p1',
            channelId: 'c1',
            channelDisplayName: '本地渠道',
            displayName: 'deepseek-v4-flash',
            remoteModelId: 'm',
            purpose: 'chat',
            inputModalities: ['text'],
            outputModalities: ['text'],
            defaults: { purpose: 'chat' },
            references: [],
          },
        ]}
      />,
    );
    await user.click(document.querySelector('[data-settings-pane="model"]')!);

    // 宿主错误属于输入框那一侧（`SubmitError`）。设置页收得到它，也不许显示——
    // 用户在这儿既看不懂"未知方法 desktop.settings"，也没有任何能对它做的事。
    expect(document.querySelector('[data-overlay="settings"] [data-host-error]')).toBeNull();

    await user.click(document.querySelector('[data-model-channel="c1"]')!);
    const card = document.querySelector('[data-model-profile="p1"]');
    // 档案是「已保存模型」那一节里的一张卡，不是散在页面上的一行字。
    expect(document.querySelector('[data-model-center]')?.contains(card)).toBe(true);

    // 保存钮在编辑器里：点了「添加模型」才有。一进模型页就摆一个保存钮，
    // 保存的是"什么都没填"。
    expect(document.querySelector('[data-model-channel-save]')).toBeNull();
    await user.click(document.querySelector('[data-model-channel-add]')!);
    expect(document.querySelector('[data-model-channel-save]')).not.toBeNull();
  });

  it('工作流旧路由落到「插件」页的技能档，且不再打开流程档', () => {
    render(<App initial={{ ...initialState(), route: 'workflows' }} />);

    expect(document.querySelector('[data-nav="workflows"]')).toBeNull();
    // 落在这一页上就该亮「插件」那一格，否则用户看到一页内容、而侧栏上一个亮的都没有。
    expect(document.querySelector('[data-nav="catalog"]')?.getAttribute('data-active')).toBe(
      'true',
    );
    expect(document.querySelector('[data-view="plugins"]')).not.toBeNull();
    expect(
      document
        .querySelector('[data-tab="skills"]')
        ?.closest('[role="tab"]')
        ?.getAttribute('aria-selected'),
    ).toBe('true');
    expect(document.querySelector('[data-tab="workflows"]')).toBeNull();
    expect(document.querySelector('[data-asset-empty="workflow"]')).toBeNull();
  });

  it('工作区与权限在输入卡页脚，不在卡外', async () => {
    const user = userEvent.setup();
    render(
      <App
        initial={{
          ...initialState(),
          workspaceId: 'w1',
          currentSessionId: 'a',
          sessions: [session({ sessionId: 'a' })],
        }}
        workspaces={[{ id: 'w1', name: 'dsh-demo' }]}
      />,
    );
    const card = document.querySelector('[data-composer="true"]');
    const footer = card?.querySelector('[data-composer-footer]');
    expect(footer).not.toBeNull();
    expect(footer?.querySelector('[data-workspace-pick]')).not.toBeNull();
    expect(footer?.querySelector('[data-permission-pick]')).not.toBeNull();
    expect(document.querySelector('[data-composer-setup]')).toBeNull();
    await user.click(document.querySelector('[data-session="a"]')!);
    expect(document.querySelector('[data-composer="true"] [data-composer-footer]')).not.toBeNull();
  });

  /**
   * 新建走命名框、本地文件夹走目录选择器——**都不走 `window.prompt`**：
   * Tauri 的 webview 里那个东西根本弹不出来，按下去只会是"点了没反应"。
   */
  it('工作区菜单可搜索、新建、打开本地文件夹', async () => {
    const user = userEvent.setup();
    const created: string[] = [];
    window.__TOPOS_PICK_FOLDER = async () => '/tmp/local-ws';
    render(
      <ComposerWorkspace
        workspaceId="w1"
        workspaces={[
          { id: 'w1', name: 'alpha-space' },
          { id: 'w2', name: 'beta-lab' },
        ]}
        onSelect={() => undefined}
        onCreate={(workspaceId) => {
          created.push(workspaceId);
        }}
      />,
    );
    await user.click(document.querySelector('[data-workspace-pick]')!);
    const menu = document.querySelector('[data-workspace-menu]');
    expect(menu).not.toBeNull();
    expect(menu?.querySelector('[data-workspace-id="w1"]')).not.toBeNull();
    expect(menu?.querySelector('[data-workspace-id="w2"]')).not.toBeNull();
    await user.type(document.querySelector('[data-workspace-search]')!, 'bet');
    expect(menu?.querySelector('[data-workspace-id="w1"]')).toBeNull();
    expect(menu?.querySelector('[data-workspace-id="w2"]')).not.toBeNull();
    await user.click(document.querySelector('[data-workspace-create]')!);
    await user.type(document.querySelector('[data-workspace-name]')!, 'fresh');
    await user.click(document.querySelector('[data-workspace-create-confirm]')!);

    await user.click(document.querySelector('[data-workspace-pick]')!);
    await user.click(document.querySelector('[data-workspace-open-folder]')!);
    // 目录对话框给的是绝对路径，交出去的**只能是末段**：core 的
    // `assertSafePathSegment` 不收带 `/` 的 workspaceId。
    await waitFor(() => {
      expect(created).toEqual(['fresh', 'local-ws']);
    });
    delete window.__TOPOS_PICK_FOLDER;
  });

  // 完全访问那一档的门（点两次才换得过去）在 `sandbox-full-access.test.tsx` 里。
  it('权限菜单摆得出三档，挑一档就换过去', async () => {
    const user = userEvent.setup();
    render(
      <App initial={{ ...initialState(), sandboxMode: 'workspace-write', workspaceId: 'w1' }} />,
    );
    await user.click(document.querySelector('[data-permission-pick]')!);
    const menu = document.querySelector('[data-permission-menu]');
    expect(menu).not.toBeNull();
    expect(menu?.querySelector('[data-sandbox-option="read-only"]')).not.toBeNull();
    expect(menu?.querySelector('[data-sandbox-option="workspace-write"]')).not.toBeNull();
    expect(menu?.querySelector('[data-sandbox-option="danger-full-access"]')).not.toBeNull();
    await user.click(document.querySelector('[data-sandbox-option="read-only"]')!);
    expect(
      document.querySelector('[data-permission-pick]')?.getAttribute('data-sandbox-mode'),
    ).toBe('read-only');
  });

  it('输入卡弹窗点空白处关闭，点菜单内不关', async () => {
    const user = userEvent.setup();
    render(
      <App
        initial={{ ...initialState(), workspaceId: 'w1' }}
        workspaces={[{ id: 'w1', name: 'alpha' }]}
        models={[
          {
            id: 'm1',
            channelId: 'c1',
            channelDisplayName: '本地渠道',
            displayName: 'one',
            remoteModelId: 'a',
            purpose: 'chat',
            inputModalities: ['text'],
            outputModalities: ['text'],
            defaults: { purpose: 'chat' },
            references: [],
          },
        ]}
        currentModelId="m1"
      />,
    );
    await user.click(document.querySelector('[data-permission-pick]')!);
    expect(document.querySelector('[data-permission-menu]')).not.toBeNull();
    await user.click(document.querySelector('[data-permission-menu]')!);
    expect(document.querySelector('[data-permission-menu]')).not.toBeNull();
    await user.click(document.body);
    /*
     * **「关掉」现在等于「退场动画跑完」。** 浮层走 `use-overlay-presence`：点外面的
     * 那一刻它立刻不可交互（`inert` + `aria-hidden`），节点要到退场结束才卸载。
     * 下面四处一律用 `waitFor` **轮询**那个条件——不是睡固定时长，断言也没放宽：
     * 每一张菜单仍必须从文档里消失。
     */
    await waitFor(() => {
      expect(document.querySelector('[data-permission-menu]')).toBeNull();
    });

    await user.click(document.querySelector('[data-workspace-pick]')!);
    expect(document.querySelector('[data-workspace-menu]')).not.toBeNull();
    await user.click(document.body);
    await waitFor(() => {
      expect(document.querySelector('[data-workspace-menu]')).toBeNull();
    });

    await user.click(document.querySelector('[data-composer-model]')!);
    expect(document.querySelector('[data-model-menu]')).not.toBeNull();
    await user.click(document.body);
    await waitFor(() => {
      expect(document.querySelector('[data-model-menu]')).toBeNull();
    });

    await user.click(document.querySelector('[data-skill-toggle]')!);
    expect(document.querySelector('[data-plus-menu]')).not.toBeNull();
    await user.click(document.body);
    await waitFor(() => {
      expect(document.querySelector('[data-plus-menu]')).toBeNull();
    });
  });

  it('输入 @ 列出对话文件而不是专家目录', async () => {
    const user = userEvent.setup();
    render(
      <App
        initial={{ ...initialState(), workspaceId: 'w1', route: 'launchpad' }}
        assets={[{ kind: 'expert', id: 'e-w1', workspaceId: 'w1' }]}
      />,
    );
    await typeComposer(user, '@');
    expect(document.querySelector('[data-at-menu]')).not.toBeNull();
    expect(document.querySelector('[data-at-menu] [data-asset-kind="expert"]')).toBeNull();
  });
});

describe('主栏滚动与输入卡', () => {
  it('无对话时输入卡居中，在启动台可视区内', () => {
    render(<App />);
    const dock = document.querySelector('[data-composer-dock="center"]');
    const pane = document.querySelector('[data-scroll-pane]');
    if (dock === null || pane === null) {
      throw new Error('layout missing');
    }
    expect(pane.contains(dock)).toBe(true);
    expect(dock.contains(document.querySelector('[data-composer="true"]'))).toBe(true);
    expect(document.querySelector('[data-composer-dock="bottom"]')).toBeNull();
  });

  it('有对话时输入卡在底部，转录单独滚动，输入卡不在滚动层里', async () => {
    const user = userEvent.setup();
    render(
      <App
        initial={{
          ...initialState(),
          currentSessionId: 'a',
          sessions: [session({ sessionId: 'a' })],
        }}
      />,
    );
    await user.click(document.querySelector('[data-session="a"]')!);
    const dock = document.querySelector('[data-composer-dock="bottom"]');
    const pane = document.querySelector('[data-scroll-pane]');
    if (dock === null || pane === null) {
      throw new Error('layout missing');
    }
    const transcript = document.querySelector('[data-view="transcript"]');
    expect(transcript).not.toBeNull();
    expect(transcript?.contains(pane)).toBe(true);
    expect(pane.querySelector('[data-composer="true"]')).toBeNull();
    expect(dock.contains(document.querySelector('[data-composer="true"]'))).toBe(true);
    expect(pane.compareDocumentPosition(dock) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('输入卡是可编辑表面而不是 textarea', async () => {
    render(<App />);
    expect(document.querySelector('form textarea')).toBeNull();
    const started = Date.now();
    while (document.querySelector('[data-composer-input][contenteditable="true"]') === null) {
      if (Date.now() - started > 5_000) {
        break;
      }
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 10);
      });
    }
    expect(document.querySelector('[data-composer-input][contenteditable="true"]')).not.toBeNull();
    expect(document.querySelector('[name="text"]')).not.toBeNull();
  });
});

/**
 * **窗口被拖出屏幕之后，这一屏还关得掉吗。**
 *
 * 设置弹窗打开时盖住工作栏，而工作栏是平时唯一的拖拽区；弹窗自己居中，窗口一旦
 * 被拖出屏幕，右上角那枚关闭按钮就落在可视区之外——用户既移不回窗口，也够不着
 * 那唯一的出口。键盘是这种处境下唯一一条不受窗口位置影响的出路。
 *
 * 此前 `Modal` 没有 `onCancel`，antd 的键盘通道整条是死的：按 Esc 什么都不会发生。
 * 判据落在**派发出去的动作**上，不在按键有没有被接住——后者对"窗口关掉了没有"
 * 这件事一个字都没说。
 */
describe('设置这一屏的键盘出路', () => {
  it('点弹窗外的空白不关闭——那块区域同时是窗口拖拽区', async () => {
    const user = userEvent.setup();
    const actions: { readonly type: string }[] = [];
    render(
      <AppSettings
        scheme="light"
        dispatch={(action) => {
          actions.push(action);
        }}
        onModelAction={async () => ({})}
        models={[]}
      />,
    );

    const wrap = document.querySelector('.ant-modal-wrap')!;
    await user.click(wrap);

    expect(actions.map((action) => action.type)).not.toContain('close-settings');
  });

  it('按 Esc 派发关闭设置，不依赖够不够得着那枚关闭按钮', async () => {
    const user = userEvent.setup();
    const actions: { readonly type: string }[] = [];
    render(
      <AppSettings
        scheme="light"
        dispatch={(action) => {
          actions.push(action);
        }}
        onModelAction={async () => ({})}
        models={[]}
      />,
    );

    await user.keyboard('{Escape}');

    expect(actions.map((action) => action.type)).toContain('close-settings');
  });
});
