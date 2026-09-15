/**
 * **用户自己那句话，要能原样再发一次。**
 *
 * 屏幕上技能、文件、专家都是芯片；鼠标划选拿到的只是芯片的**显示名**，粘回输入框是一行
 * 裸字，引用整个没了——而那行字读起来跟原句一模一样，用户看不出自己刚刚丢了什么。
 * 所以这颗按钮交出去的必须是**输入框文法**（`@skill{...}`），不是屏幕上的人话。
 *
 * 往返的另一半（粘回去还原成芯片）在 `composer-mention-paste.test.tsx`。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { type TranscriptState } from '@/features/conversation/model/transcript/transcript-types.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(navigator, 'clipboard');
});

function userTranscript(text: string, at?: number): TranscriptState {
  return {
    rows: [
      {
        id: 'u1',
        kind: 'text',
        frozen: true,
        role: 'user',
        text,
        seq: 1,
        ...(at === undefined ? {} : { at }),
      },
    ],
    lastSeq: 1,
    seen: new Set<string>(),
  };
}

/**
 * jsdom 没有剪贴板。`writeText` 是这里唯一要看的那一格。
 *
 * **必须在 `userEvent.setup()` 之后装**：那一句自己会往 `navigator.clipboard` 上挂一份
 * 假货（供它的 copy / paste API 用），先装的会被它盖掉——实测过，盖掉之后这里的
 * `written` 永远是空的，而按钮照样显示"已复制"，用例红得毫无线索。
 */
function stubClipboard(): { written: string[]; fail: (on: boolean) => void } {
  const written: string[] = [];
  let failing = false;
  Object.defineProperty(navigator, 'clipboard', {
    value: {
      writeText: async (text: string) => {
        if (failing) {
          throw new Error('拒绝写入剪贴板');
        }
        written.push(text);
      },
    },
    configurable: true,
  });
  return {
    written,
    fail: (on: boolean) => {
      failing = on;
    },
  };
}

function copyButton(): HTMLElement {
  const button = document.querySelector<HTMLElement>('[data-role="user"] [data-copy-user-message]');
  expect(button).not.toBeNull();
  return button as HTMLElement;
}

describe('复制用户消息', () => {
  it('复制出的是输入框文法，不是芯片上的显示名', async () => {
    const user = userEvent.setup();
    const clipboard = stubClipboard();
    render(
      <TranscriptPane
        transcript={userTranscript('@skill{ai-nslide-skill} 制作一份 12 页的材料')}
        session={undefined}
      />,
    );

    await user.click(copyButton());

    await waitFor(() => {
      expect(clipboard.written).toEqual(['@skill{ai-nslide-skill} 制作一份 12 页的材料']);
    });
  });

  it('文件与专家的标识和名字都留在剪贴板里', async () => {
    const user = userEvent.setup();
    const clipboard = stubClipboard();
    render(
      <TranscriptPane
        transcript={userTranscript('@expert{local-claude-code|Claude Code} 读 @file{a1|notes.md}')}
        session={undefined}
      />,
    );

    await user.click(copyButton());

    await waitFor(() => {
      expect(clipboard.written).toEqual([
        '@expert{local-claude-code|Claude Code} 读 @file{a1|notes.md}',
      ]);
    });
  });

  /**
   * 老日志里那句 `/research 你好` 屏幕上已经被补成芯片。剪贴板里若还是旧记法，
   * 复制出去的就不是屏幕上看见的那句话。
   */
  it('老日志的斜杠记法先归一，再进剪贴板', async () => {
    const user = userEvent.setup();
    const clipboard = stubClipboard();
    render(<TranscriptPane transcript={userTranscript('/research 你好')} session={undefined} />);

    await user.click(copyButton());

    await waitFor(() => {
      expect(clipboard.written).toEqual(['@skill{research} 你好']);
    });
  });

  it('写进去了才认，按钮上才有那一格', async () => {
    const user = userEvent.setup();
    stubClipboard();
    render(<TranscriptPane transcript={userTranscript('你好')} session={undefined} />);

    await user.click(copyButton());

    await waitFor(() => {
      expect(copyButton().getAttribute('data-copied')).toBe('true');
    });
  });

  /**
   * 骗人的"已复制"会让用户带着空剪贴板去粘贴。
   *
   * 先成功一次再让写入被拒：**等的是那一格从 `true` 翻回 `false`**，而不是睡一觉再看它
   * 有没有变——后者在实现慢一拍时会绿得毫无道理。
   *
   * 等待窗口卡在自动复原（1.6s）之前：否则这条用例连"写入被拒"都不必发生也会绿——
   * 对勾自己就会翻回去。
   */
  it('写入被拒时把已复制收回去', async () => {
    const user = userEvent.setup();
    const clipboard = stubClipboard();
    render(<TranscriptPane transcript={userTranscript('你好')} session={undefined} />);

    await user.click(copyButton());
    await waitFor(() => {
      expect(copyButton().getAttribute('data-copied')).toBe('true');
    });

    clipboard.fail(true);
    await user.click(copyButton());

    await waitFor(
      () => {
        expect(copyButton().getAttribute('data-copied')).toBe('false');
      },
      { timeout: 400 },
    );
  });

  /**
   * 非安全上下文的 webview 里 `navigator.clipboard` 整个不在。
   *
   * `userEvent.setup()` 会自己挂一份假剪贴板，所以这一档要**在 setup 之后把它摘掉**
   * ——不摘的话这条用例测的是"有剪贴板时点一下"，与它的名字毫无关系。
   */
  it('根本没有剪贴板时，点它不炸也不谎报', async () => {
    const user = userEvent.setup();
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
    render(<TranscriptPane transcript={userTranscript('你好')} session={undefined} />);

    await user.click(copyButton());

    expect(copyButton().getAttribute('data-copied')).toBe('false');
  });

  /**
   * **对勾不能一直挂着。** 同一句话会被复制第二次、第三次；停在对勾上的那颗按钮，
   * 用户点完第二次不知道有没有生效。这里等的是它自己翻回去（轮询，不是睡一觉）。
   */
  it('已复制过一会儿自行复原', async () => {
    const user = userEvent.setup();
    stubClipboard();
    render(<TranscriptPane transcript={userTranscript('你好')} session={undefined} />);

    await user.click(copyButton());
    await waitFor(() => {
      expect(copyButton().getAttribute('data-copied')).toBe('true');
    });

    await waitFor(
      () => {
        expect(copyButton().getAttribute('data-copied')).toBe('false');
      },
      { timeout: 4000 },
    );
  });

  /** 历史会话没有时刻（协议里没有"用户消息"事件），那一行不能因此整格消失。 */
  it('没有时刻的历史消息照样复制得走', async () => {
    const user = userEvent.setup();
    const clipboard = stubClipboard();
    render(
      <TranscriptPane transcript={userTranscript('@skill{research} 你好')} session={undefined} />,
    );

    await user.click(copyButton());

    await waitFor(() => {
      expect(clipboard.written).toEqual(['@skill{research} 你好']);
    });
  });

  it('有时刻时复制与时刻在同一行', async () => {
    render(
      <TranscriptPane transcript={userTranscript('你好', 1_757_000_000_000)} session={undefined} />,
    );

    await waitFor(() => {
      expect(copyButton()).not.toBeNull();
    });
    expect(
      copyButton().closest('[data-user-actions="true"]')?.querySelector('time'),
    ).not.toBeNull();
  });
});
