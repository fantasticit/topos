/**
 * **会话标题里的 mention 要画成芯片，不是把 `@skill{...}` 原样印出来。**
 *
 * `MentionText` 早就存在（`TaskListCard` 与 markdown 正文都在用），只是这两处没接上：
 * 侧栏那一行与工作栏那条会话名各自直出 `session.preview`。用户看到的是
 * `@skill{create-topos-plugin} 随便开发个插件` 这样一串带花括号的原文——
 * 而同一句话在输入框里、在任务清单里都是芯片。同一个东西三处长相不同。
 *
 * 断言钉在**芯片这个结构**（`data-mention-kind` / `data-mention-id`）上，不钉文案：
 * 芯片里显示 id 还是 label 是呈现层的事，"这里是一枚 skill 芯片"才是行为。
 *
 * 同时钉住**原文仍然可取**：`data-session-title` / `data-thread-title` 上那份原始串是
 * 搜索与用例的判据，画成芯片不该把它弄丢。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { initialState } from '@/app/composition/app-state.js';
import { AppSidebar } from '@/app/shell/AppSidebar.js';
import { AppWorkbar } from '@/app/shell/AppWorkbar.js';
import { type UiSession } from '@/features/conversation/model/session.js';

afterEach(cleanup);

const TITLE = '@skill{create-topos-plugin} 随便开发个插件';

function sessionWith(preview: string): UiSession {
  return {
    sessionId: 's1',
    workspaceId: 'ws',
    phase: 'idle',
    pendingRequests: [],
    preview,
  } as UiSession;
}

describe('工作栏的会话名', () => {
  it('把 @skill{...} 画成芯片，而不是印出花括号', () => {
    const view = render(
      <AppWorkbar route="transcript" connected threadId="s1" threadTitle={TITLE} />,
    );

    const chip = view.container.querySelector('[data-mention-kind="skill"]');
    expect(chip?.getAttribute('data-mention-id')).toBe('create-topos-plugin');
    expect(view.container.textContent).not.toContain('@skill{');
  });

  it('原始串仍留在属性上，搜索与用例照旧取得到', () => {
    const view = render(
      <AppWorkbar route="transcript" connected threadId="s1" threadTitle={TITLE} />,
    );

    expect(
      view.container.querySelector('[data-workbar-thread]')?.getAttribute('data-thread-title'),
    ).toBe(TITLE);
  });
});

describe('侧栏的任务行', () => {
  function renderSidebar() {
    return render(
      <AppSidebar
        state={{ ...initialState(), workspaceId: 'ws', sessions: [sessionWith(TITLE)] }}
        dispatch={() => undefined}
        workspaces={[]}
        onNew={() => undefined}
        onSelectWorkspace={() => undefined}
        onCreateWorkspace={() => undefined}
      />,
    );
  }

  it('把 @skill{...} 画成芯片', () => {
    const view = renderSidebar();

    const row = view.container.querySelector('[data-session="s1"]');
    expect(row?.querySelector('[data-mention-kind="skill"]')?.getAttribute('data-mention-id')).toBe(
      'create-topos-plugin',
    );
    expect(row?.textContent).not.toContain('@skill{');
  });

  it('原始串仍留在属性上', () => {
    const view = renderSidebar();

    expect(
      view.container.querySelector('[data-session="s1"]')?.getAttribute('data-session-title'),
    ).toBe(TITLE);
  });
});
