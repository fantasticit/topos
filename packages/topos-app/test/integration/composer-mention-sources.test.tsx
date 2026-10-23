/**
 * 输入框 `@` 列表里插件贡献的候选节（通用 `@` 候选提供者，design §23.22）。
 *
 * 平台只认来源给的节标题、名称、说明与头像种子：节标题原样画、候选选中插入一条 Agent 提及，
 * 键盘上下走的是「插件候选 → 文件」同一条线。占位句里的词取有候选的来源声明的提示。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { BrandIconProvider } from '@topos/ui/shared/ui/BrandIcon.js';
import { AppComposer } from '@/features/conversation/ui/composer/AppComposer.js';
import type { MentionPort } from '@/features/mention-sources/index.js';

afterEach(cleanup);

const OWNER = '@fixture/roster';

function mentions(refresh = vi.fn()): MentionPort {
  return {
    refresh,
    dormant: [],
    sections: [
      {
        owner: OWNER,
        source: 'people',
        title: '当前可点名的 Agent',
        hint: '可点名对象',
        candidates: [
          {
            owner: OWNER,
            source: 'people',
            id: 'slide-developer',
            label: '幻灯片开发',
            detail: '@slide-developer · 本机 · 示例助手',
            seed: 'slide-developer',
            product: 'brand-a',
          },
          {
            owner: OWNER,
            source: 'people',
            id: 'slide-reviewer',
            label: '质量评审',
            detail: '@slide-reviewer · 本机 · 示例助手B',
            product: 'brand-b',
          },
        ],
      },
    ],
  };
}

const DECLARED = new Map([['brand-a', { src: 'data:image/svg+xml;base64,PHN2Zy8+' }]]);

function composer(input: { onSend?: ReturnType<typeof vi.fn>; port?: MentionPort } = {}) {
  const onSend = input.onSend ?? vi.fn();
  return {
    onSend,
    view: render(
      <BrandIconProvider icons={DECLARED}>
        <AppComposer
          mentions={input.port ?? mentions()}
          workspaceId="ws"
          sandboxMode="workspace-write"
          placement="transcript"
          files={[{ id: 'uploads/readme.md', name: 'readme.md', origin: 'workspace' }]}
          workspaces={[]}
          dispatch={() => undefined}
          onSend={onSend}
          onStop={() => undefined}
          onSelectWorkspace={() => undefined}
          onCreateWorkspace={() => undefined}
        />
      </BrandIconProvider>,
    ),
  };
}

/* 浮层经 `DocumentOverlay` portal 到 `document.body`，因此一律查 `baseElement`。 */
describe('`/` 列表里插件贡献的候选节', () => {
  it('键盘选择后插入插件声明的引用，且不自动发送', async () => {
    const refresh = vi.fn();
    const port: MentionPort = {
      sections: [],
      dormant: [],
      refresh,
      slashSections: [
        {
          owner: '@fixture/guide',
          source: 'guides',
          title: '可用指引',
          trigger: 'slash',
          mentionKind: 'guide',
          candidates: [
            { owner: '@fixture/guide', source: 'guides', id: 'research', label: '研究' },
          ],
        },
      ],
    };
    const { view, onSend } = composer({ port });
    (view.baseElement.querySelector('[data-composer-input]') as HTMLElement).focus();
    await userEvent.keyboard('/{Enter}');
    await waitFor(() =>
      expect(
        view.baseElement.querySelector('[data-mention-kind="guide"][data-mention-id="research"]'),
      ).not.toBeNull(),
    );
    expect(onSend).not.toHaveBeenCalled();
    expect(refresh).toHaveBeenCalled();
  });
});

describe('`＋` 菜单里的插件候选节', () => {
  function slashPort(
    candidates = [
      {
        owner: '@fixture/guide',
        source: 'guides',
        id: 'research',
        label: '研究',
        detail: '检索多份资料',
      },
    ],
  ): MentionPort {
    return {
      sections: [],
      dormant: [],
      refresh: vi.fn(),
      slashSections: [
        {
          owner: '@fixture/guide',
          source: 'guides',
          title: '可用指引',
          trigger: 'slash',
          mentionKind: 'guide',
          candidates,
        },
      ],
    };
  }

  it('来源有候选时在一级菜单出现，展开后插入结构化引用且不自动发送', async () => {
    const port = slashPort();
    const { view, onSend } = composer({ port });
    const input = view.baseElement.querySelector('[data-composer-input]') as HTMLElement;
    await userEvent.click(input);
    await userEvent.keyboard('已有正文');
    await userEvent.click(view.getByLabelText('添加'));

    const section = view.baseElement.querySelector(
      '[data-plus-item="extension:@fixture/guide:guides"]',
    );
    expect(section).not.toBeNull();
    await userEvent.click(section!);
    await userEvent.click(view.baseElement.querySelector('[data-plus-candidate="research"]')!);

    expect(
      view.baseElement.querySelector('[data-mention-kind="guide"][data-mention-id="research"]'),
    ).not.toBeNull();
    expect(input.textContent).toContain('已有正文');
    await waitFor(() => expect(view.baseElement.querySelector('[data-plus-menu]')).toBeNull());
    expect(onSend).not.toHaveBeenCalled();
    expect(port.refresh).toHaveBeenCalled();
  });

  it('空来源与没有引用类型的来源不占一级菜单', async () => {
    const empty = slashPort([]);
    const port: MentionPort = {
      ...empty,
      slashSections: [
        ...(empty.slashSections ?? []),
        {
          owner: '@fixture/guide',
          source: 'other',
          title: '无效来源',
          trigger: 'slash',
          candidates: [{ owner: '@fixture/guide', source: 'other', id: 'x', label: 'X' }],
        },
      ],
    };
    const { view } = composer({ port });
    await userEvent.click(view.getByLabelText('添加'));
    expect(view.baseElement.querySelector('[data-plus-item^="extension:"]')).toBeNull();
  });

  it('候选子菜单按 Escape 关闭且保留草稿', async () => {
    const { view } = composer({ port: slashPort() });
    const input = view.baseElement.querySelector('[data-composer-input]') as HTMLElement;
    await userEvent.click(input);
    await userEvent.keyboard('已有正文');
    await userEvent.click(view.getByLabelText('添加'));
    await userEvent.click(
      view.baseElement.querySelector('[data-plus-item="extension:@fixture/guide:guides"]')!,
    );
    (view.baseElement.querySelector('[data-plus-candidate="research"]') as HTMLElement).focus();

    await userEvent.keyboard('{Escape}');

    await waitFor(() => expect(view.baseElement.querySelector('[data-plus-menu]')).toBeNull());
    expect(input.textContent).toContain('已有正文');
  });
});

describe('`@` 列表里插件贡献的候选节', () => {
  it.each([
    [0, 'expert', 'slide-developer'],
    [2, 'file', 'uploads/readme.md'],
  ])('插件候选和文件共存时，键盘索引 %i 选择正确对象', async (steps, kind, id) => {
    const view = render(
      <AppComposer
        mentions={mentions()}
        workspaceId="ws"
        sandboxMode="workspace-write"
        placement="transcript"
        dispatch={vi.fn()}
        onSend={vi.fn()}
        files={[{ id: 'uploads/readme.md', name: 'readme.md', origin: 'workspace' }]}
      />,
    );
    await userEvent.click(view.baseElement.querySelector('[data-composer-input]')!);
    await userEvent.keyboard(`@${'{ArrowDown}'.repeat(Number(steps))}{Enter}`);
    await waitFor(() => {
      expect(
        view.baseElement.querySelector(`[data-mention-kind="${kind}"][data-mention-id="${id}"]`),
      ).not.toBeNull();
    });
  });

  it('节标题、名称、说明原样来自来源；产品名取品牌图标；列表打开时重取一次', async () => {
    const refresh = vi.fn();
    const { view } = composer({ port: mentions(refresh) });
    (view.baseElement.querySelector('[data-composer-input]') as HTMLElement).focus();
    await userEvent.keyboard('@');

    const section = view.baseElement.querySelector(
      `[data-mention-section="people"][data-mention-owner="${OWNER}"]`,
    );
    expect(section?.textContent).toContain('当前可点名的 Agent');
    const developer = section?.querySelector('[data-mention-id="slide-developer"]');
    expect(developer?.getAttribute('data-mention-label')).toBe('幻灯片开发');
    expect(developer?.textContent).toContain('@slide-developer · 本机 · 示例助手');
    expect(developer?.querySelector('[data-brand-icon]')).not.toBeNull();
    // 没有声明图标的种子不拿别人的图顶，画通用占位。
    const reviewer = section?.querySelector('[data-mention-id="slide-reviewer"]');
    expect(reviewer?.querySelector('[data-brand-icon]')).toBeNull();
    expect(refresh).toHaveBeenCalled();
  });

  it('针按名称、标识与说明过滤，过滤空了的节整节不摆', async () => {
    const { view } = composer();
    (view.baseElement.querySelector('[data-composer-input]') as HTMLElement).focus();
    await userEvent.keyboard('@评审');

    expect(view.baseElement.querySelector('[data-mention-id="slide-reviewer"]')).not.toBeNull();
    expect(view.baseElement.querySelector('[data-mention-id="slide-developer"]')).toBeNull();
    await userEvent.keyboard('{Backspace}{Backspace}没有这个人');
    expect(view.baseElement.querySelector('[data-mention-section]')).toBeNull();
  });

  it('选中候选插入 Agent 提及，标识与名字一起随本轮消息发送', async () => {
    const { view, onSend } = composer();
    (view.baseElement.querySelector('[data-composer-input]') as HTMLElement).focus();
    await userEvent.keyboard('@');
    await userEvent.click(
      view.baseElement.querySelector('[data-mention-section] [data-mention-id="slide-developer"]')!,
    );

    await waitFor(() => {
      expect(
        view.baseElement.querySelector(
          '[data-mention-kind="expert"][data-mention-id="slide-developer"]',
        ),
      ).not.toBeNull();
    });
    await userEvent.click(view.baseElement.querySelector('[data-composer-send="send"]')!);
    expect(String(onSend.mock.calls[0]?.[0]?.text ?? '')).toContain(
      '@expert{slide-developer|幻灯片开发}',
    );
  });

  it('占位句嵌入有候选的来源声明的提示；没有候选时退回只说文件', () => {
    const { view } = composer();
    expect(view.baseElement.querySelector('[data-composer-input]')?.textContent ?? '').toBe('');
    expect(view.baseElement.innerHTML).toContain('@ 引用可点名对象或文件');
    cleanup();
    const empty = composer({ port: { refresh: vi.fn(), dormant: [], sections: [] } });
    expect(empty.view.baseElement.innerHTML).toContain('@ 引用文件，/ 调用命令');
  });
});

describe('`@` 列表底部的「插件已停用」提示（S-APP-17）', () => {
  const dormant = { owner: '@fixture/dormant', title: '合成插件', source: '合成来源' };

  function withDormant(list: MentionPort['dormant'], dispatch = vi.fn()) {
    const onSend = vi.fn();
    render(
      <AppComposer
        mentions={{ ...mentions(), dormant: list }}
        workspaceId="ws"
        sandboxMode="workspace-write"
        placement="transcript"
        files={[{ id: 'uploads/readme.md', name: 'readme.md', origin: 'workspace' }]}
        workspaces={[]}
        dispatch={dispatch}
        onSend={onSend}
        onStop={() => undefined}
        onSelectWorkspace={() => undefined}
        onCreateWorkspace={() => undefined}
      />,
    );
    return { onSend, dispatch };
  }

  it('有已停用的来源才出现；不是候选，方向键跳过它；按钮去插件页；不拦发送', async () => {
    const user = userEvent.setup();
    const { onSend, dispatch } = withDormant([dormant]);
    await user.click(document.querySelector('[data-composer] [contenteditable]')!);
    await user.keyboard('@');
    await waitFor(() =>
      expect(document.querySelector('[data-dormant-mention="true"]')).not.toBeNull(),
    );
    const listbox = document.querySelector('[data-at-menu] [role="listbox"]');
    expect(listbox?.getAttribute('aria-describedby')).toBe(
      document.querySelector('[data-dormant-mention-notes]')?.id,
    );
    expect(listbox?.contains(document.querySelector('[data-dormant-mention]'))).toBe(false);
    const options = document.querySelectorAll('[data-at-menu] [role="option"]').length;
    for (let step = 0; step < options + 2; step += 1) {
      await user.keyboard('{ArrowDown}');
      expect(
        document.querySelector('[data-dormant-mention] [data-picker-active="true"]'),
      ).toBeNull();
    }
    await user.click(document.querySelector('[data-dormant-mention-action="plugins"]')!);
    expect(dispatch).toHaveBeenCalledWith({ type: 'route', route: 'plugins' });

    await user.click(document.querySelector('[data-composer] [contenteditable]')!);
    await user.keyboard('{Escape}手打的 @合成来源 一句话');
    await user.click(document.querySelector('[data-composer-send]')!);
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it('来源所属插件都在运行时不出现', async () => {
    const user = userEvent.setup();
    withDormant([]);
    await user.click(document.querySelector('[data-composer] [contenteditable]')!);
    await user.keyboard('@');
    await waitFor(() => expect(document.querySelector('[data-at-menu]')).not.toBeNull());
    expect(document.querySelector('[data-dormant-mention]')).toBeNull();
  });
});

describe('作为收件人登记的来源（design §23.15 v2 修订·偏差 2）', () => {
  it('选中即放到草稿开头作为收件人，报出所属插件；主模型的选择器随之收起', async () => {
    const onRecipient = vi.fn();
    const port = mentions();
    const recipientPort: MentionPort = {
      ...port,
      sections: port.sections.map((section) => ({ ...section, insert: 'recipient' as const })),
    };
    const view = render(
      <AppComposer
        mentions={recipientPort}
        workspaceId="ws"
        sandboxMode="workspace-write"
        placement="transcript"
        workspaces={[]}
        dispatch={() => undefined}
        onSend={vi.fn()}
        onRecipient={onRecipient}
      />,
    );
    (view.baseElement.querySelector('[data-composer-input]') as HTMLElement).focus();
    await userEvent.keyboard('@');
    await userEvent.click(
      view.baseElement.querySelector('[data-mention-section] [data-mention-id="slide-reviewer"]')!,
    );
    await waitFor(() =>
      expect(onRecipient).toHaveBeenLastCalledWith({
        id: 'slide-reviewer',
        label: '质量评审',
        owner: OWNER,
      }),
    );
    expect(
      view.baseElement.querySelector(
        '[data-mention-kind="agent"][data-mention-id="slide-reviewer"]',
      ),
    ).not.toBeNull();
    // 沙箱档位只管主模型那一路：交给插件的这一句不摆它。
    expect(view.baseElement.querySelector('[data-sandbox-mode]')).toBeNull();
  });
});
