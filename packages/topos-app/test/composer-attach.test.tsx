/**
 * 输入框里的**上传附件**。
 *
 * 用户给的文件必须落进工作区的 `uploads/`，并在消息里变成一个 chip——模型据此拿到
 * 一条**精确的路径**，而不是"我刚上传了一张图"这种它无从下手的说法。
 *
 * chip 复用已有的 `file` mention 文法（`@file{路径|名字}`）：附件不是第四种东西，
 * 它就是一份工作区里的文件，只不过来路是用户。另造一类的代价是提交、hydrate、
 * 投影三处都要各认一遍。
 *
 * 判据是结构：按钮在不在、上传调用带了什么、编辑器里有没有那个 chip。不断言文案。
 */
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { AppComposer } from '@/AppComposer.js';
import { uploadAsMention } from '@/attachments.js';
import { initialState } from '@/app-state.js';

afterEach(() => {
  cleanup();
});

function composer(props: Record<string, unknown>) {
  return (
    <AppComposer
      workspaceId="w1"
      sandboxMode={initialState().sandboxMode}
      dispatch={() => undefined}
      placement="transcript"
      {...props}
    />
  );
}

function pick(name: string, text: string): File {
  return new File([text], name, { type: 'text/plain' });
}

describe('输入框上传附件', () => {
  it('宿主给了上传能力才摆按钮', () => {
    const { unmount } = render(composer({}));
    expect(document.querySelector('[data-composer-attach]')).toBeNull();
    unmount();

    render(composer({ onUpload: async () => ({ path: 'uploads/a.txt' }) }));
    expect(document.querySelector('[data-composer-attach]')).not.toBeNull();
  });

  it('选中文件后上传，并把返回的路径插成 chip', async () => {
    const asked: Array<{ name: string; bytes: string }> = [];
    render(
      composer({
        onUpload: async (name: string, bytes: string) => {
          asked.push({ name, bytes });
          return { path: `uploads/${name}` };
        },
      }),
    );

    const input = document.querySelector('[data-composer-attach-input]');
    fireEvent.change(input as Element, { target: { files: [pick('报告.txt', '正文')] } });

    await waitFor(() => {
      expect(asked).toHaveLength(1);
    });
    expect(asked[0]?.name).toBe('报告.txt');
    // 内容按 base64 交给宿主：控制面是 JSON，塞不下裸字节。
    expect(Buffer.from(asked[0]?.bytes ?? '', 'base64').toString('utf8')).toBe('正文');

    await waitFor(() => {
      expect(
        document.querySelector('[data-mention-kind="file"][data-mention-id="uploads/报告.txt"]'),
      ).not.toBeNull();
    });
  });

  it('一次选多份就逐个上传，每份一个 chip', async () => {
    const seen: string[] = [];
    render(
      composer({
        onUpload: async (name: string) => {
          seen.push(name);
          return { path: `uploads/${name}` };
        },
      }),
    );

    fireEvent.change(document.querySelector('[data-composer-attach-input]') as Element, {
      target: { files: [pick('甲.txt', '1'), pick('乙.txt', '2')] },
    });

    await waitFor(() => {
      expect(seen).toEqual(['甲.txt', '乙.txt']);
    });
    await waitFor(() => {
      expect(document.querySelectorAll('[data-mention-kind="file"]')).toHaveLength(2);
    });
  });

  it('上传失败不插 chip——插了就是在说一份并不存在的文件', async () => {
    render(
      composer({
        onUpload: async () => undefined,
      }),
    );

    fireEvent.change(document.querySelector('[data-composer-attach-input]') as Element, {
      target: { files: [pick('丢了.txt', 'x')] },
    });

    await waitFor(() => {
      expect(document.querySelector('[data-composer-attach]')).not.toBeNull();
    });
    expect(document.querySelector('[data-mention-kind="file"]')).toBeNull();
  });
});

describe('接线：App 把上传接到宿主上', () => {
  it('点附件选文件，发出去的是 workspace.upload，插回来的是它给的路径', async () => {
    const { App } = await import('@/App.js');
    const { createFakeHost } = await import('./fake-host.js');

    const host = createFakeHost();
    const original = host.call.bind(host);
    const answers: Record<string, unknown> = {
      'workspace.list': [{ id: 'main', name: 'main' }],
      'workspace.upload': { path: 'uploads/宿主起的名.txt' },
    };
    host.call = async (method, params) => {
      const reply = await original(method, params);
      return method in answers ? answers[method] : reply;
    };

    render(<App bridge={host} initial={initialState()} />);

    await waitFor(() => {
      expect(document.querySelector('[data-composer-attach-input]')).not.toBeNull();
    });
    fireEvent.change(document.querySelector('[data-composer-attach-input]') as Element, {
      target: { files: [pick('用户挑的.txt', '内容')] },
    });

    await waitFor(() => {
      expect(host.calls.some((entry) => entry.method === 'workspace.upload')).toBe(true);
    });
    const sent = host.calls.find((entry) => entry.method === 'workspace.upload');
    expect(sent?.params?.name).toBe('用户挑的.txt');

    // 插进去的是**宿主给的路径**，不是客户端拿文件名拼的。
    await waitFor(() => {
      expect(document.querySelector('[data-mention-id="uploads/宿主起的名.txt"]')).not.toBeNull();
    });
  });
});

/**
 * **芯片上写的名字必须是盘上真有的那个。**
 *
 * 宿主会改名：同名不覆盖加后缀、危险字符换 `_`（含 `{}`，因为 mention 文法会把它们
 * 剥掉）。用原名当标签的话，用户在芯片、消息、盘上会看到三个不一样的名字，一个正确的
 * 都没有——而他下次打开 `@` 看到的是自己没起过的那个。
 */
describe('芯片上的名字跟着落盘名走', () => {
  it('宿主改了名字时，芯片写的是改后那个，不是用户挑的那个', async () => {
    const mention = await uploadAsMention(pick('设计稿{终版}.png', 'x'), async () => ({
      path: 'uploads/设计稿_终版_.png',
    }));

    expect(mention).toEqual({
      kind: 'file',
      id: 'uploads/设计稿_终版_.png',
      label: '设计稿_终版_.png',
    });
  });

  it('落在子目录里时只取最后一段当名字', async () => {
    const mention = await uploadAsMention(pick('封面.png', 'x'), async () => ({
      path: 'uploads/照片/封面.png',
    }));

    expect(mention?.label).toBe('封面.png');
  });
});
