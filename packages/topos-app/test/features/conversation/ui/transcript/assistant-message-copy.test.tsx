/**
 * **助手那条回复的复制按钮，要和用户那一侧一样有回响。**
 *
 * 这一颗此前是自己手写的一行：`navigator.clipboard?.writeText(text)`，不 await、不看
 * 结果、不改任何状态。屏幕上的后果是**它只有「点击前」一种样子**——点下去什么都不变，
 * 用户唯一能做的是再点一次，然后还是不确定。更糟的是那行写法绕开了 `copyToClipboard`：
 * 非安全上下文的 webview 里 `navigator.clipboard` 整个不在，那一下是静默失败，
 * 而按钮看起来与成功时一模一样。
 *
 * 用户那一侧的同一组事实由 `user-message-copy.test.tsx` 守着；这一份只问助手这一侧
 * ——两侧现在共用 `MessageCopyButton`，但"共用"这件事本身不是断言，**行为才是**：
 * 哪天有人又在这里手写一颗，这一份会红。
 *
 * ## 为什么整份用假时钟
 *
 * 对勾 1.6 秒后自己翻回去，而这里要问的几件事都卡在那根时间轴上。用真时钟跑，
 * 这些用例在"自动复原恰好先到"时会绿得毫无道理——它测不出自己想测的那件事。
 */
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { type TranscriptState } from '@/features/conversation/model/transcript/transcript-types.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';

/** 与 `MessageCopyButton` 里那条同一个值。 */
const COPIED_MS = 1600;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  Reflect.deleteProperty(navigator, 'clipboard');
});

/** 助手那一轮：`role` 缺席即助手（用户那一侧才写 `role: 'user'`）。 */
function assistantTranscript(...texts: readonly string[]): TranscriptState {
  return {
    rows: texts.map((text, index) => ({
      id: `a${index}`,
      kind: 'text' as const,
      frozen: true,
      text,
      seq: index + 1,
    })),
    lastSeq: texts.length,
    seen: new Set<string>(),
  };
}

/** jsdom 没有剪贴板。`writeText` 是这里唯一要看的那一格。 */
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
  const button = document.querySelector<HTMLElement>(
    '[data-role="assistant"] [data-row-actions] [data-copy-row]',
  );
  expect(button).not.toBeNull();
  return button as HTMLElement;
}

async function elapse(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function clickCopy(): Promise<void> {
  fireEvent.click(copyButton());
  await elapse(0);
}

describe('复制助手回复', () => {
  it('把这一轮的正文放进剪贴板', async () => {
    const clipboard = stubClipboard();
    render(
      <TranscriptPane
        transcript={assistantTranscript('结论在上面那张表里。')}
        session={undefined}
      />,
    );

    await clickCopy();

    expect(clipboard.written).toEqual(['结论在上面那张表里。']);
  });

  /** 一轮里的多段正文是一整条回复，复制走的必须是整条而不是第一段。 */
  it('同一轮的多段正文按行合成一段', async () => {
    const clipboard = stubClipboard();
    render(
      <TranscriptPane transcript={assistantTranscript('第一段', '第二段')} session={undefined} />,
    );

    await clickCopy();

    expect(clipboard.written).toEqual(['第一段\n第二段']);
  });

  /**
   * **这一条是整份用例的主语。** 改坏它的办法是把按钮换回 `navigator.clipboard?.writeText`
   * ——那样点完 `data-copied` 永远是 `false`，这里当场红。
   */
  it('写进去了才认，按钮上才有那一格', async () => {
    stubClipboard();
    render(<TranscriptPane transcript={assistantTranscript('你好')} session={undefined} />);

    await clickCopy();

    expect(copyButton().getAttribute('data-copied')).toBe('true');
  });

  it('已复制过一会儿自行复原', async () => {
    stubClipboard();
    render(<TranscriptPane transcript={assistantTranscript('你好')} session={undefined} />);

    await clickCopy();
    await elapse(COPIED_MS - 100);
    expect(copyButton().getAttribute('data-copied')).toBe('true');

    await elapse(200);
    expect(copyButton().getAttribute('data-copied')).toBe('false');
  });

  it('第二次点击把对勾的计时重新起算', async () => {
    stubClipboard();
    render(<TranscriptPane transcript={assistantTranscript('你好')} session={undefined} />);

    await clickCopy();
    await elapse(COPIED_MS - 200);
    await clickCopy();

    // 此刻已过第一次点击后的 1.6 秒，而第二次点击才过去 400 毫秒。
    await elapse(400);
    expect(copyButton().getAttribute('data-copied')).toBe('true');

    await elapse(COPIED_MS);
    expect(copyButton().getAttribute('data-copied')).toBe('false');
  });

  /**
   * 骗人的"已复制"会让用户带着空剪贴板去粘贴。先成功一次再让写入被拒：
   * 等的是那一格从 `true` 翻回 `false`——时间由假时钟掌着，自动复原还没到点。
   */
  it('写入被拒时把已复制收回去', async () => {
    const clipboard = stubClipboard();
    render(<TranscriptPane transcript={assistantTranscript('你好')} session={undefined} />);

    await clickCopy();
    expect(copyButton().getAttribute('data-copied')).toBe('true');

    clipboard.fail(true);
    await clickCopy();

    expect(copyButton().getAttribute('data-copied')).toBe('false');
  });

  /**
   * 非安全上下文的 webview 里 `navigator.clipboard` 整个不在。**这一条正是那一行手写
   * 实现最要命的地方**：它 `?.` 一下就静默过去了，屏幕上毫无差别。
   *
   * 同样先成功一次：只断言"点完还是 `false`"没有区分力——那本来就是初始值。
   */
  it('根本没有剪贴板时，点它不炸也不谎报', async () => {
    stubClipboard();
    render(<TranscriptPane transcript={assistantTranscript('你好')} session={undefined} />);

    await clickCopy();
    expect(copyButton().getAttribute('data-copied')).toBe('true');

    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
    await clickCopy();

    expect(copyButton().getAttribute('data-copied')).toBe('false');
  });

  /** 谁先决议不由点击顺序说了算；迟到的那个结果必须被丢掉。 */
  it('两次点击乱序决议时只认最后一次', async () => {
    const settle: Array<(ok: boolean) => void> = [];
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: () =>
          new Promise<void>((resolve, reject) => {
            settle.push((ok) => (ok ? resolve() : reject(new Error('拒绝写入剪贴板'))));
          }),
      },
      configurable: true,
    });
    render(<TranscriptPane transcript={assistantTranscript('你好')} session={undefined} />);

    fireEvent.click(copyButton());
    fireEvent.click(copyButton());
    settle[1]?.(true);
    await elapse(0);
    expect(copyButton().getAttribute('data-copied')).toBe('true');

    settle[0]?.(false);
    await elapse(0);

    expect(copyButton().getAttribute('data-copied')).toBe('true');
  });
});
