import { cleanup, fireEvent, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { App } from '@/App.js';
import { AppSettings } from '@/AppSettings.js';
import { ComposerWorkspace } from '@/ComposerWorkspace.js';
import { initialState, reduceApp, launchpadEntries, type UiSession } from '@/app-state.js';
import { FORBIDDEN_NAV, PRIMARY_NAV } from '@/nav.js';
import { buildPayload, resolveSlash, SANDBOX_CHOICES } from '@/slash.js';
import { contrastPair, nextScheme, THEME_ROLES } from '@/theme.js';
import { applyFrame, emptyTranscript, groupTurns, visibleRows } from '@/transcript-model.js';
import type { LibraryRow } from '@/live-state.js';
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

function appearanceInput(name: string): HTMLInputElement {
  const host = document.querySelector(`[data-appearance-${name}]`);
  const input = host instanceof HTMLInputElement ? host : host?.querySelector('input');
  if (!(input instanceof HTMLInputElement)) {
    throw new Error(`appearance field ${name}`);
  }
  return input;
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
    expect(document.querySelector('[data-overlay="settings"]')).not.toBeNull();
    await user.click(document.querySelector('[data-close-settings]')!);
    expect(document.querySelector('[data-session-id]')?.getAttribute('data-session-id')).toBe(
      'sess-a',
    );
    expect(document.querySelector('[data-overlay="settings"]')).toBeNull();
  });

  it('一级导航是闭集，不含 Craft/Plan/Ask，也不把任务/空间做成一级', () => {
    expect(PRIMARY_NAV).toEqual(['new', 'assistant', 'library']);
    expect(FORBIDDEN_NAV.some((id) => (PRIMARY_NAV as readonly string[]).includes(id))).toBe(false);
    expect((PRIMARY_NAV as readonly string[]).includes('tasks')).toBe(false);
    render(<App />);
    expect(document.querySelector('[data-nav="tasks"]')).toBeNull();
    expect(document.querySelector('[data-nav="craft"]')).toBeNull();
    expect(document.querySelector('[data-nav="project"]')).toBeNull();
    expect(document.querySelector('[data-nav="assistant"]')).not.toBeNull();
    expect(document.querySelector('[data-nav="library"]')).not.toBeNull();
    expect(document.querySelector('[data-nav="more"]')).toBeNull();
    expect(document.querySelector('[data-nav="workflows"]')).toBeNull();
    expect(document.querySelector('[data-nav="connectors"]')).toBeNull();
  });

  it('斜杠列出全部技能，不按工作区裁剪，也不混入专家', async () => {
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
    expect(document.querySelector('[data-slash-menu] [data-asset-id="e-w1"]')).toBeNull();
    expect(document.querySelector('[data-slash-section="skills"]')).not.toBeNull();
    expect(document.querySelector('[data-slash-section="commands"]')).not.toBeNull();
  });

  it('加号打开技能目录，可搜索，管理技能进连接器', async () => {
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
    expect(document.querySelector('[data-plus-menu] [data-plus-item="expert"]')).not.toBeNull();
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
    expect(document.querySelector('[data-view="connectors"]')).not.toBeNull();
  });

  it('加号打开专家目录，点选留下专家片', async () => {
    const user = userEvent.setup();
    render(
      <App
        initial={{ ...initialState(), workspaceId: 'w1', route: 'launchpad' }}
        assets={[
          { kind: 'expert', id: 'e-w1', workspaceId: 'w1', summary: 'builder' },
          { kind: 'expert', id: 'e-other', workspaceId: 'w2' },
          { kind: 'skill', id: 'alpha', workspaceId: 'w1' },
        ]}
      />,
    );
    await user.click(document.querySelector('[data-skill-toggle]')!);
    await user.click(document.querySelector('[data-plus-item="expert"]')!);
    expect(document.querySelector('[data-expert-menu] [data-asset-id="e-w1"]')).not.toBeNull();
    expect(document.querySelector('[data-expert-menu] [data-asset-id="e-other"]')).not.toBeNull();
    expect(document.querySelector('[data-expert-menu] [data-asset-id="alpha"]')).toBeNull();
    await user.click(document.querySelector('[data-expert-menu] [data-asset-id="e-w1"]')!);
    expect(document.querySelector('[data-expert-chip="e-w1"]')).not.toBeNull();
  });

  it('输入卡内可选模型，配置自定义模型打开设置', async () => {
    const user = userEvent.setup();
    render(
      <App
        initial={{ ...initialState(), route: 'launchpad' }}
        models={[
          {
            id: 'm1',
            displayName: 'one',
            baseUrl: 'http://127.0.0.1:11434/v1',
            model: 'a',
            apiKeySet: true,
          },
          {
            id: 'm2',
            displayName: 'two',
            baseUrl: 'http://127.0.0.1:11434/v1',
            model: 'b',
            apiKeySet: false,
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
    expect(document.querySelector('[data-asset-id="e-other"]')).toBeNull();
    expect(launchpadEntries([{ kind: 'skill', id: 'x', workspaceId: 'w2' }], 'w1')).toEqual([]);
  });

  it('切主题后对比角色仍存在', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(document.querySelector('[data-open-settings]')!);
    const before = document.querySelector('[data-scheme]')?.getAttribute('data-scheme');
    await user.click(document.querySelector('[data-scheme-toggle]')!);
    const after = document.querySelector('[data-scheme]')?.getAttribute('data-scheme');
    expect([
      before,
      after,
      contrastPair('dark').foreground,
      THEME_ROLES.includes('foreground'),
    ]).toEqual(['light', nextScheme('light'), 'foreground', true]);
  });

  it('外观用输入框改字体字号，并可上传背景图', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(document.querySelector('[data-open-settings]')!);
    const font = appearanceInput('font');
    const image = appearanceInput('bg-image');
    expect(document.querySelector('[data-font-option]')).toBeNull();
    expect(document.querySelector('[data-skin-option="native"]')).not.toBeNull();
    expect(document.querySelectorAll('[data-type-size-step]').length).toBe(7);
    await user.clear(font);
    await user.type(font, 'Menlo, monospace');
    await user.click(document.querySelector('[data-type-size-step="12"]')!);
    await user.upload(
      image,
      new File([new Uint8Array([1, 2, 3])], 'wall.png', { type: 'image/png' }),
    );
    const started = Date.now();
    while (document.documentElement.getAttribute('data-bg-image') !== 'on') {
      if (Date.now() - started > 5_000) {
        throw new Error('等待背景图超时');
      }
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 10);
      });
    }
    expect([
      document.documentElement.getAttribute('data-font'),
      document.documentElement.getAttribute('data-size'),
      document.documentElement.getAttribute('data-bg-image'),
      document.documentElement.getAttribute('data-skin') === 'native',
    ]).toEqual(['Menlo, monospace', '12', 'on', false]);
    await user.click(document.querySelector('[data-skin-option="native"]')!);
    expect(document.documentElement.getAttribute('data-bg-image')).toBe('off');
    expect(document.documentElement.getAttribute('data-skin')).toBe('native');
  });

  it('主题中心没有阅读开关，主题卡带预览', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(document.querySelector('[data-open-settings]')!);
    expect(document.querySelector('[data-readability-toggle]')).toBeNull();
    expect(document.querySelector('[data-readability-label]')).toBeNull();
    expect(document.querySelector('[data-theme-section="reading"]')).toBeNull();
    expect(document.querySelector('[data-skin-preview="native"]')).not.toBeNull();
    expect(document.querySelector('[data-theme-section="skins"]')).not.toBeNull();
    expect(document.querySelectorAll('[data-native-style]').length).toBeGreaterThanOrEqual(4);
    expect(
      document.querySelector('[data-current-skin] [data-native-style="paper"]'),
    ).not.toBeNull();
    await user.click(document.querySelector('[data-current-skin] [data-native-style="paper"]')!);
    expect(document.documentElement.getAttribute('data-skin')).toBe('native-paper');
    expect(document.documentElement.getAttribute('data-bg-image')).toBe('off');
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
          seen: new Set([1, 2]),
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
          seen: new Set([1]),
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
          seen: new Set([1]),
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
          seen: new Set([1, 2, 3]),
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

  it('用户发出技能后气泡变成胶囊，不是纯文本斜杠', () => {
    render(
      <App
        initial={{ ...initialState(), route: 'transcript', currentSessionId: 'a' }}
        transcript={{
          lastSeq: 1,
          seen: new Set([1]),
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
    expect(
      document.querySelector('[data-role="user"] [data-skill-capsule="slide-generator-skill"]'),
    ).not.toBeNull();
  });

  it('本会话产物画成横条，并给出查看全部入口', () => {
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
          seen: new Set([1]),
          rows: [{ id: 'a', kind: 'text', frozen: true, seq: 1, text: 'done' }],
        }}
        library={[
          libraryItem({ id: 'f1', name: '工作汇报.pptx', bytes: 215450, sessionId: 'a' }),
          libraryItem({ id: 'f2', name: 'other.md', sessionId: 'b' }),
        ]}
      />,
    );
    expect(document.querySelector('[data-artifact-card="f1"]')).not.toBeNull();
    expect(document.querySelector('[data-artifact-card="f2"]')).toBeNull();
    expect(document.querySelector('[data-artifact-all]')?.getAttribute('data-artifact-count')).toBe(
      '1',
    );
  });

  it('过程行有则进正文，没有就不占位', () => {
    const { unmount } = render(
      <App
        initial={{ ...initialState(), route: 'transcript', currentSessionId: 'a' }}
        transcript={{
          lastSeq: 4,
          seen: new Set([1, 2, 3, 4]),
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
          seen: new Set([1]),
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
  it('composer 发送携带 workspaceId + sandboxMode，选项不含 danger-full-access', () => {
    const payload = buildPayload({ workspaceId: 'w', sandboxMode: 'read-only', text: 'x' });
    expect([
      payload.workspaceId,
      payload.sandboxMode,
      SANDBOX_CHOICES.includes('danger-full-access' as never),
    ]).toEqual(['w', 'read-only', false]);
  });

  it('已注册斜杠命令不进模型历史，且有回执', () => {
    const sent: unknown[] = [];
    render(<App onSend={(payload) => sent.push(payload)} />);
    const form = document.querySelector('form') as HTMLFormElement;
    const input = document.querySelector('[name="text"]') as HTMLInputElement;
    input.value = '/help';
    fireEvent.submit(form);
    expect([resolveSlash('/help').kind, form.dataset.receipt, sent]).toEqual([
      'command',
      'help',
      [],
    ]);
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
  it('资料库列表能区分已清理与可用，已清理不可取回', () => {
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

  it('资料库按会话分组，可按类型和名称收窄', async () => {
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
    expect(
      document.querySelector('[data-library-group="s1"] [data-library-id="a"]'),
    ).not.toBeNull();
    expect(
      document.querySelector('[data-library-group="s2"] [data-library-id="b"]'),
    ).not.toBeNull();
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
    await user.click(document.querySelector('[data-library-id="gone"]')!);
    expect(retrieved).toEqual([]);
    expect(document.querySelector('[data-preview-overlay]')).toBeNull();
    await user.click(document.querySelector('[data-library-id="txt"]')!);
    expect(retrieved).toEqual(['txt']);
    expect(
      document.querySelector('[data-preview-overlay]')?.getAttribute('data-preview-mode'),
    ).toBe('text');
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

  it('空间段列出工作区，点行选用', async () => {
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
    expect(document.querySelector('[data-space="w1"]')?.getAttribute('data-current')).toBe('true');
    await user.click(document.querySelector('[data-space="w2"]')!);
    expect(document.querySelector('[data-space="w2"]')?.getAttribute('data-current')).toBe('true');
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
    expect(document.querySelector('[data-sidebar]')?.getAttribute('data-collapsed')).toBe('true');
    expect(document.querySelector('[data-session]')).toBeNull();
    expect(document.querySelector('[data-space]')).toBeNull();
  });

  it('资料库是一级导航，点开进资料库', async () => {
    const user = userEvent.setup();
    render(<App />);
    expect(document.querySelector('[data-nav="more"]')).toBeNull();
    await user.click(document.querySelector('[data-nav="library"]')!);
    expect(document.querySelector('[data-main]')?.getAttribute('data-main')).toBe('library');
    expect(document.querySelector('[data-view="library"]')).not.toBeNull();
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
    expect(document.querySelector('[data-model-add]')).not.toBeNull();
    expect(document.querySelector('[data-model-config-key="config.json"]')).not.toBeNull();
    await user.click(document.querySelector('[data-model-add]')!);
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
        models={[
          {
            id: 'p1',
            displayName: 'deepseek-v4-flash',
            baseUrl: 'http://127.0.0.1:11434/v1',
            model: 'm',
            apiKeySet: true,
          },
        ]}
      />,
    );
    await user.click(document.querySelector('[data-settings-pane="model"]')!);
    expect(document.querySelector('[data-overlay="settings"] [data-host-error]')).toBeNull();
    expect(document.querySelector('[data-model-empty]')).toBeNull();
    expect(
      document.querySelector('[data-model-profile="p1"]')?.getAttribute('data-model-key-set'),
    ).toBe('true');
    expect(document.querySelector('[data-model-profile="p1"]')?.hasAttribute('hidden')).toBe(false);
    await user.click(document.querySelector('[data-model-add]')!);
    expect(document.querySelector('[data-model-save]')).not.toBeNull();
  });

  it('模型页空态添加后写出 core 档案字段', async () => {
    const user = userEvent.setup();
    const saved: Record<string, unknown>[] = [];
    render(
      <AppSettings
        scheme="light"
        dispatch={() => undefined}
        models={[]}
        onSaveModel={(draft) => {
          saved.push(draft);
        }}
      />,
    );
    await user.click(document.querySelector('[data-settings-pane="model"]')!);
    expect(document.querySelector('[data-model-empty]')).not.toBeNull();
    await user.click(document.querySelector('[data-model-add]')!);
    await user.type(document.querySelector('[data-model-name]')!, 'llama3');
    await user.type(document.querySelector('[data-model-key]')!, 'sk');
    await user.click(document.querySelector('[data-model-save]')!);
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      id: 'ollama-llama3',
      baseUrl: 'http://127.0.0.1:11434/v1',
      model: 'llama3',
      fillUsage: [],
      apiKey: 'sk',
    });
    expect(String(saved[0]?.displayName ?? '').includes('llama3')).toBe(true);
  });

  it('工作流不在一级导航，路由落到连接器流程页', () => {
    render(<App initial={{ ...initialState(), route: 'workflows' }} />);
    expect(document.querySelector('[data-nav="workflows"]')).toBeNull();
    expect(document.querySelector('[data-view="connectors"]')).not.toBeNull();
    expect(document.querySelector('[data-workflow-empty]')).toBeNull();
    expect(document.querySelector('[data-asset-empty="workflow"]')).not.toBeNull();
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

  it('工作区菜单可搜索、新建、打开本地文件夹', async () => {
    const user = userEvent.setup();
    const created: string[] = [];
    const prompt = vi.spyOn(window, 'prompt');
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
    expect(document.querySelector('[data-workspace-create-modal]')).not.toBeNull();
    await user.type(document.querySelector('[data-workspace-name]')!, 'fresh');
    await user.click(document.querySelector('[data-workspace-create-confirm]')!);
    expect(document.querySelector('[data-workspace-create-modal]')).toBeNull();
    await user.click(document.querySelector('[data-workspace-pick]')!);
    await user.click(document.querySelector('[data-workspace-open-folder]')!);
    expect(created).toEqual(['fresh', 'local-ws']);
    expect(prompt).not.toHaveBeenCalled();
    prompt.mockRestore();
    delete window.__TOPOS_PICK_FOLDER;
  });

  it('权限菜单只有沙箱两档，不含完全访问', async () => {
    const user = userEvent.setup();
    render(
      <App initial={{ ...initialState(), sandboxMode: 'workspace-write', workspaceId: 'w1' }} />,
    );
    await user.click(document.querySelector('[data-permission-pick]')!);
    const menu = document.querySelector('[data-permission-menu]');
    expect(menu).not.toBeNull();
    expect(menu?.querySelector('[data-sandbox-option="read-only"]')).not.toBeNull();
    expect(menu?.querySelector('[data-sandbox-option="workspace-write"]')).not.toBeNull();
    expect(menu?.querySelector('[data-sandbox-option="danger-full-access"]')).toBeNull();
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
            displayName: 'one',
            baseUrl: 'http://127.0.0.1:11434/v1',
            model: 'a',
            apiKeySet: true,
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
    expect(document.querySelector('[data-permission-menu]')).toBeNull();

    await user.click(document.querySelector('[data-workspace-pick]')!);
    expect(document.querySelector('[data-workspace-menu]')).not.toBeNull();
    await user.click(document.body);
    expect(document.querySelector('[data-workspace-menu]')).toBeNull();

    await user.click(document.querySelector('[data-composer-model]')!);
    expect(document.querySelector('[data-model-menu]')).not.toBeNull();
    await user.click(document.body);
    expect(document.querySelector('[data-model-menu]')).toBeNull();

    await user.click(document.querySelector('[data-skill-toggle]')!);
    expect(document.querySelector('[data-plus-menu]')).not.toBeNull();
    await user.click(document.body);
    expect(document.querySelector('[data-plus-menu]')).toBeNull();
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
    expect(pane.querySelector('[data-view="transcript"]')).not.toBeNull();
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
