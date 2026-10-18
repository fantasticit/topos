/**
 * composer 队头应答：审批回车不提交；kernel / 未知没有允许键；选择题带 choiceId。
 */
import { cleanup, fireEvent, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { AppComposer } from '@/features/conversation/ui/composer/AppComposer.js';
import { ComposerAnswer } from '@/features/conversation/ui/requests/ComposerAnswer.js';
import { type PendingRequest } from '@/platform/host/contracts/pending-request.js';

afterEach(cleanup);

it('结构化命令目标存在时仍展示完整命令原文与候选范围', async () => {
  const user = userEvent.setup();
  const command = 'printf "one"\nprintf "two"';
  const pending: PendingRequest = {
    id: 'command-1',
    request: {
      type: 'permission',
      violation: {
        kind: 'command.exact',
        shell: 'bash',
        cwd: '/ws',
        command,
        sandboxMode: 'read-only',
      },
      target: {
        kind: 'command',
        shell: 'bash',
        cwd: '/ws',
        commandHash: 'a'.repeat(64),
        sandboxMode: 'read-only',
      },
      candidates: [
        {
          id: 'directory',
          scope: 'workspace',
          action: 'deny',
          matcher: { kind: 'path', root: '/reports', access: 'write' },
        },
      ],
    },
  };
  render(<ComposerAnswer pending={pending} onAnswer={() => undefined} />);
  expect(document.querySelector('[data-approval-command]')?.textContent).toBe(command);
  await user.click(document.querySelector('[data-scope-options] summary')!);
  await user.click(document.querySelector('[role="combobox"]')!);
  await user.click(
    document.querySelector('.ant-select-dropdown [data-answer-candidate="directory"]')!,
  );
  expect(document.querySelector('[data-candidate-range="directory"]')?.textContent).toContain(
    '/reports',
  );
});

const head: PendingRequest = {
  id: 'ap1',
  request: {
    type: 'permission',
    violation: { kind: 'path.outside', path: '/x', workspaceRoot: '/w', access: 'write' },
  },
};

const kernelPending: PendingRequest = {
  id: 'ap-k',
  request: {
    type: 'permission',
    violation: {
      kind: 'path.outside',
      path: '/x',
      workspaceRoot: '/w',
      access: 'write',
      enforcedBy: 'kernel',
    },
  },
};

const externalServicePending: PendingRequest = {
  id: 'ap-service',
  request: {
    type: 'permission',
    violation: {
      kind: 'host.tool',
      tool: 'remote__documents__search',
      scope: 'external-service',
      address: 'https://127.0.0.1:9443/service',
    },
  },
};

const governedPending: PendingRequest = {
  id: 'ap-governed',
  request: {
    type: 'permission',
    violation: { kind: 'tool.side-effect', tool: 'Write', effect: 'write' },
    candidates: [
      { id: 'allow-call', action: 'allow', scope: 'call' },
      {
        id: 'allow-session-path',
        action: 'allow',
        scope: 'session',
        matcher: { kind: 'path', root: 'C:\\projects', access: 'write' },
      },
      {
        id: 'allow-workspace-path',
        action: 'allow',
        scope: 'workspace',
        matcher: { kind: 'path', root: 'C:\\projects', access: 'write' },
      },
      {
        id: 'allow-workspace-service',
        action: 'allow',
        scope: 'workspace',
        matcher: {
          kind: 'external-tool',
          provider: 'fixture-provider',
          service: 'remote',
          configDigest: 'digest-1',
        },
      },
      { id: 'deny-call', action: 'deny', scope: 'call' },
      {
        id: 'deny-workspace-path',
        action: 'deny',
        scope: 'workspace',
        matcher: { kind: 'path', root: 'C:\\projects', access: 'write' },
      },
    ],
  },
};

const choicePending: PendingRequest = {
  id: 'q1',
  request: {
    type: 'input',
    prompt: '哪一个？',
    choices: [
      { id: 'e', label: '东' },
      { id: 'w', label: '西' },
    ],
  },
};

const manyChoices: PendingRequest = {
  id: 'q9',
  request: {
    type: 'input',
    prompt: '挑一个？',
    choices: Array.from({ length: 7 }, (_unused, index) => ({
      id: `c${index + 1}`,
      label: `选项 ${index + 1}`,
    })),
  },
};

const multiplePending: PendingRequest = {
  id: 'qm',
  request: {
    type: 'input',
    prompt: '选择多项',
    multiple: true,
    choices: [
      { id: 'e', label: '东' },
      { id: 'w', label: '西' },
    ],
  },
};

describe('composer 应答面', () => {
  it('审批回车不提交，允许一次才发 session.answer', async () => {
    const user = userEvent.setup();
    const calls: unknown[] = [];
    render(
      <AppComposer
        workspaceId="w"
        sandboxMode="workspace-write"
        placement="transcript"
        dispatch={() => undefined}
        pending={head}
        onAnswer={(payload) => calls.push(payload)}
      />,
    );
    expect(document.querySelector('[data-composer-input]')).toBeNull();
    expect(document.querySelector('[data-plus-toggle]')).toBeNull();
    expect(document.querySelector('[data-composer-model]')).not.toBeNull();
    expect(document.querySelector('[data-permission-pick]')).not.toBeNull();
    await user.keyboard('{Meta>}{Enter}{/Meta}');
    expect(calls).toEqual([]);
    await user.click(document.querySelector('[data-answer-allow]')!);
    expect(calls).toEqual([{ type: 'permission', decision: 'allowed-once' }]);
  });

  it('kernel 越界没有允许键', () => {
    render(<ComposerAnswer pending={kernelPending} onAnswer={() => undefined} />);
    expect(document.querySelector('[data-answer-allow]')).toBeNull();
    expect(document.querySelector('[data-answer-reject]')).not.toBeNull();
  });

  it('外部服务审批可选择当前工作区持续允许，普通审批不显示该动作', async () => {
    const user = userEvent.setup();
    const calls: unknown[] = [];
    const { rerender } = render(
      <ComposerAnswer
        pending={externalServicePending}
        onAnswer={(payload) => calls.push(payload)}
      />,
    );

    await user.click(document.querySelector('[data-answer-allow-workspace]')!);
    expect(calls).toEqual([
      { type: 'permission', decision: 'allowed-once', approvalScope: 'workspace' },
    ]);

    rerender(<ComposerAnswer pending={head} onAnswer={() => undefined} />);
    expect(document.querySelector('[data-answer-allow-workspace]')).toBeNull();
  });

  it('结构化审批候选可选任务、工作区允许与工作区拒绝', async () => {
    const user = userEvent.setup();
    const calls: unknown[] = [];
    render(
      <ComposerAnswer pending={governedPending} onAnswer={(payload) => calls.push(payload)} />,
    );

    await user.click(document.querySelector('[role="combobox"]')!);
    expect(document.querySelector('[data-answer-candidate="allow-session-path"]')).not.toBeNull();
    expect(document.querySelector('[data-answer-candidate="deny-workspace-path"]')).not.toBeNull();
    await user.click(
      document.querySelector(
        '.ant-select-dropdown [data-answer-candidate="allow-workspace-service"]',
      )!,
    );
    expect(
      document.querySelector('[data-candidate-range="allow-workspace-service"]')?.textContent,
    ).toContain('remote');
    expect(document.querySelector('[data-permission-summary]')).not.toBeNull();
    expect(document.querySelector('[data-approval-target]')).not.toBeNull();
    await user.click(document.querySelector('[role="combobox"]')!);
    await user.click(
      document.querySelector(
        '.ant-select-dropdown [data-answer-candidate="allow-workspace-path"]',
      )!,
    );
    await user.click(document.querySelector('[data-answer-confirm]')!);
    expect(calls).toEqual([
      { type: 'permission', decision: 'allowed-once', candidateId: 'allow-workspace-path' },
    ]);
  });

  it('未知请求没有审批键，无法应答提交 unavailable', async () => {
    const user = userEvent.setup();
    const calls: unknown[] = [];
    render(
      <ComposerAnswer
        pending={{
          id: 'u1',
          request: { type: '$unknown', unknownType: 'x', payload: {} },
        }}
        onAnswer={(payload) => calls.push(payload)}
      />,
    );
    expect(document.querySelector('[data-answer-allow]')).toBeNull();
    expect(document.querySelector('[data-answer-reject]')).toBeNull();
    expect(document.querySelector('[data-answer-cancel]')).toBeNull();
    await user.click(document.querySelector('[data-answer-unavailable]')!);
    expect(calls).toEqual([{ type: 'input', outcome: 'unavailable' }]);
  });

  it('选择题提交带 choiceId', async () => {
    const user = userEvent.setup();
    const calls: unknown[] = [];
    render(<ComposerAnswer pending={choicePending} onAnswer={(payload) => calls.push(payload)} />);
    expect(document.querySelector('[data-composer-input]')).toBeNull();
    // 自由回答保留入口，选择前不展示输入框。
    expect(document.querySelector('[data-answer-custom]')).not.toBeNull();
    await user.click(document.querySelector('[data-answer-choice="e"]')!);
    expect(calls).toEqual([]);
    await user.click(document.querySelector('[data-answer-submit]')!);
    expect(calls).toEqual([{ type: 'input', outcome: 'answered', choiceId: 'e', value: '东' }]);
  });

  it('多选逐项切换，提交时带全部 choiceIds', async () => {
    const user = userEvent.setup();
    const calls: unknown[] = [];
    render(
      <ComposerAnswer pending={multiplePending} onAnswer={(payload) => calls.push(payload)} />,
    );
    await user.click(document.querySelector('[data-answer-choice="e"]')!);
    await user.click(document.querySelector('[data-answer-choice="w"]')!);
    expect(
      (document.querySelector('input[data-answer-choice="e"]') as HTMLInputElement).checked,
    ).toBe(true);
    await user.click(document.querySelector('[data-answer-submit]')!);
    expect(calls).toEqual([
      { type: 'input', outcome: 'answered', choiceIds: ['e', 'w'], value: '东、西' },
    ]);
  });

  it('URL 提问不自动打开，点击链接才交给安全外链能力', async () => {
    const user = userEvent.setup();
    const opened: unknown[] = [];
    Object.assign(window, {
      __TAURI_INTERNALS__: { invoke: async (...args: unknown[]) => opened.push(args) },
    });
    render(
      <ComposerAnswer
        pending={{
          id: 'qu',
          request: { type: 'input', prompt: '完成登录', url: 'https://127.0.0.1/authorize' },
        }}
        onAnswer={() => undefined}
      />,
    );
    expect(opened).toEqual([]);
    await user.click(document.querySelector('[data-answer-url-link]')!);
    expect(opened).toHaveLength(1);
    delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  });

  it('多行提问使用组合键发送时，回车不调用 onAnswer', async () => {
    const user = userEvent.setup();
    const calls: unknown[] = [];
    render(
      <ComposerAnswer
        pending={{
          id: 'q1',
          request: { type: 'input', prompt: '?', multiline: true },
        }}
        sendShortcut="modifier-enter"
        onAnswer={(payload) => calls.push(payload)}
      />,
    );
    const field = document.querySelector('[data-answer-text]') as HTMLElement;
    field.focus();
    await user.keyboard('hi{Enter}');
    expect(calls).toEqual([]);
  });

  it('选项按序编号，问题正文在卡片上', () => {
    render(<ComposerAnswer pending={choicePending} onAnswer={() => undefined} />);
    expect(
      document.querySelector('[data-composer-answer="q1"] [data-answer-prompt]'),
    ).not.toBeNull();
    expect(
      [...document.querySelectorAll('[data-answer-choice]')].map((node) =>
        node.getAttribute('data-answer-index'),
      ),
    ).toEqual(['1', '2']);
  });

  it('题干与选项共用连续滚动区，分页和提交控件留在区外', () => {
    render(<ComposerAnswer pending={choicePending} onAnswer={() => undefined} />);
    const scroll = document.querySelector('[data-answer-scroll]');
    expect(scroll).not.toBeNull();
    expect(scroll?.querySelector('[data-answer-prompt]')).not.toBeNull();
    expect(scroll?.querySelector('[data-answer-choice]')).not.toBeNull();
    expect(scroll?.querySelector('[data-answer-pager]')).toBeNull();
    expect(scroll?.querySelector('[data-answer-submit]')).toBeNull();
  });

  it('一页放得下时两个箭头都按不动', () => {
    render(<ComposerAnswer pending={choicePending} onAnswer={() => undefined} />);
    const pager = document.querySelector('[data-answer-pager]');
    expect(pager?.getAttribute('data-answer-page-index')).toBe('1');
    expect(pager?.getAttribute('data-answer-page-count')).toBe('1');
    expect(
      (document.querySelector('[data-answer-page="prev"]') as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(
      (document.querySelector('[data-answer-page="next"]') as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it('选项装不下一页时翻页换出后面的那些', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    render(<ComposerAnswer pending={manyChoices} onAnswer={() => undefined} />);
    expect(
      document.querySelector('[data-answer-pager]')?.getAttribute('data-answer-page-count'),
    ).toBe('2');
    expect(document.querySelector('[data-answer-choice="c7"]')).toBeNull();
    await user.click(document.querySelector('[data-answer-page="next"]')!);
    expect(document.querySelector('[data-answer-choice="c7"]')).not.toBeNull();
    expect(document.querySelector('[data-answer-choice="c1"]')).toBeNull();
    expect(
      document.querySelector('[data-answer-choice="c7"]')?.getAttribute('data-answer-index'),
    ).toBe('7');
  });

  it('未选择时回车不产生回答', async () => {
    const user = userEvent.setup();
    const calls: unknown[] = [];
    render(<ComposerAnswer pending={choicePending} onAnswer={(payload) => calls.push(payload)} />);
    await user.keyboard('{Enter}');
    expect(calls).toEqual([]);
  });

  it('键盘选择后按提交快捷键，提交已选择的选项', async () => {
    const user = userEvent.setup();
    const calls: unknown[] = [];
    render(<ComposerAnswer pending={choicePending} onAnswer={(payload) => calls.push(payload)} />);
    (document.querySelector('input[data-answer-choice="w"]') as HTMLInputElement).focus();
    await user.keyboard(' ');
    expect(calls).toEqual([]);
    await user.keyboard('{Enter}');
    expect(calls).toEqual([{ type: 'input', outcome: 'answered', choiceId: 'w', value: '西' }]);
  });

  it('Esc 等于取消', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const calls: unknown[] = [];
    render(<ComposerAnswer pending={choicePending} onAnswer={(payload) => calls.push(payload)} />);
    await user.keyboard('{Escape}');
    expect(calls).toEqual([{ type: 'input', outcome: 'cancelled' }]);
  });

  it('其他补充里写了字，提交发的就是那句话', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const calls: unknown[] = [];
    render(<ComposerAnswer pending={choicePending} onAnswer={(payload) => calls.push(payload)} />);
    await user.click(document.querySelector('[data-answer-custom]')!);
    await user.type(document.querySelector('[data-answer-text]') as HTMLTextAreaElement, '都不是');
    await user.click(document.querySelector('[data-answer-submit]')!);
    expect(calls).toEqual([{ type: 'input', outcome: 'answered', value: '都不是' }]);
  });

  it('pending.id 换成另一条时文本草稿清空', async () => {
    const user = userEvent.setup();
    const pendingOf = (id: string): PendingRequest => ({
      id,
      request: { type: 'input', prompt: '?' },
    });
    const { rerender } = render(
      <ComposerAnswer pending={pendingOf('q1')} onAnswer={() => undefined} />,
    );
    const field = document.querySelector('[data-answer-text]') as HTMLTextAreaElement;
    await user.type(field, 'hello');
    expect(field.value).toBe('hello');
    rerender(<ComposerAnswer pending={pendingOf('q2')} onAnswer={() => undefined} />);
    expect((document.querySelector('[data-answer-text]') as HTMLTextAreaElement).value).toBe('');
  });
});

describe('composer 自由回答快捷键', () => {
  it('输入法组合阶段的 Enter 不提交回答', () => {
    const calls: unknown[] = [];
    render(
      <ComposerAnswer
        pending={{ id: 'q-ime', request: { type: 'input', prompt: '请补充说明' } }}
        sendShortcut="enter"
        onAnswer={(payload) => calls.push(payload)}
      />,
    );
    const field = document.querySelector('[data-answer-text]') as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: '拼音' } });
    fireEvent.keyDown(field, { key: 'Enter', isComposing: true });

    expect(calls).toEqual([]);
    expect(field.value).toBe('拼音');
  });

  it('旧版 WebView 的 IME keyCode 229 不提交回答', () => {
    const calls: unknown[] = [];
    render(
      <ComposerAnswer
        pending={{ id: 'q-ime-legacy', request: { type: 'input', prompt: '请补充说明' } }}
        sendShortcut="enter"
        onAnswer={(payload) => calls.push(payload)}
      />,
    );
    const field = document.querySelector('[data-answer-text]') as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: '拼音' } });
    fireEvent.keyDown(field, { key: 'Enter', keyCode: 229 });

    expect(calls).toEqual([]);
    expect(field.value).toBe('拼音');
  });

  it('选择组合键发送后，Enter 换行且 Cmd+Enter 提交完整的多行回答', async () => {
    const user = userEvent.setup();
    const calls: unknown[] = [];
    render(
      <ComposerAnswer
        pending={{ id: 'q-lines', request: { type: 'input', prompt: '请补充说明' } }}
        sendShortcut="modifier-enter"
        onAnswer={(payload) => calls.push(payload)}
      />,
    );
    const field = document.querySelector('[data-answer-text]') as HTMLTextAreaElement;
    await user.type(field, '第一行{Enter}第二行');

    expect(calls).toEqual([]);
    expect(field.value).toBe('第一行\n第二行');

    await user.keyboard('{Meta>}{Enter}{/Meta}');
    expect(calls).toEqual([{ type: 'input', outcome: 'answered', value: '第一行\n第二行' }]);
  });

  it('选择组合键发送后，选项里的其他补充同样允许 Enter 换行', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const calls: unknown[] = [];
    render(
      <ComposerAnswer
        pending={choicePending}
        sendShortcut="modifier-enter"
        onAnswer={(payload) => calls.push(payload)}
      />,
    );
    await user.click(document.querySelector('[data-answer-custom]')!);
    const field = document.querySelector('[data-answer-text]') as HTMLTextAreaElement;
    await user.type(field, '第一行{Enter}第二行');

    expect(calls).toEqual([]);
    expect(field.value).toBe('第一行\n第二行');

    await user.keyboard('{Meta>}{Enter}{/Meta}');
    expect(calls).toEqual([{ type: 'input', outcome: 'answered', value: '第一行\n第二行' }]);
  });

  it('待回答工具栏沿用用户选择的发送快捷键', async () => {
    const user = userEvent.setup();
    const calls: unknown[] = [];
    render(
      <AppComposer
        workspaceId="w"
        sandboxMode="workspace-write"
        placement="transcript"
        composerSendShortcut="enter"
        dispatch={() => undefined}
        pending={{ id: 'q-shortcut', request: { type: 'input', prompt: '请补充说明' } }}
        onAnswer={(payload) => calls.push(payload)}
      />,
    );
    const field = document.querySelector('[data-answer-text]') as HTMLTextAreaElement;
    await user.type(field, '第一行');
    await user.keyboard('{Control>}{Enter}{/Control}');
    await user.keyboard('第二行');

    expect(calls).toEqual([]);
    expect(field.value).toBe('第一行\n第二行');

    await user.keyboard('{Enter}');
    expect(calls).toEqual([{ type: 'input', outcome: 'answered', value: '第一行\n第二行' }]);
  });
});

it('提问材料区键盘可达并有无障碍名称', () => {
  /*
   * WebKit 不把滚动容器自动放进 Tab 序，而桌面端正是 WKWebView——少了这一格，键盘
   * 用户读不到被截掉的正文，而他正要照着这份材料作答。仓里命令区（`ComposerPermissionAnswer`）
   * 是同一个写法。
   */
  render(
    <ComposerAnswer
      pending={{
        id: 'ask',
        request: { type: 'input', prompt: '请过一遍这份大纲', multiline: true },
      }}
      onAnswer={() => undefined}
    />,
  );
  const scroller = document.querySelector<HTMLElement>('[data-prompt-scroll]')!;
  expect(scroller.tabIndex).toBe(0);
  expect(scroller.getAttribute('aria-label')).not.toBe(null);
});
