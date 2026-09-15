/**
 * **用户自己那句话，要能原样再发一次。**
 *
 * 屏幕上技能、文件、专家都是芯片；鼠标划选拿到的只是芯片的**显示名**，粘回输入框是一行
 * 裸字，引用整个没了——而那行字读起来跟原句一模一样，用户看不出自己刚刚丢了什么。
 * 所以这颗按钮交出去的必须是**输入框文法**（`@skill{...}`），不是屏幕上的人话。
 *
 * 往返的另一半（粘回去还原成芯片）在 `composer/composer-mention-paste.test.tsx`。
 *
 * ## 为什么整份用假时钟
 *
 * 对勾 1.6 秒后自己翻回去，而这里要问的几件事都卡在那根时间轴上：连点两次有没有重新
 * 计时、写入被拒时那一格是不是真的被收回去。用真时钟跑，这些用例在"自动复原恰好先到"
 * 时会**绿得毫无道理**——它测不出自己想测的那件事。假时钟把这层含糊去掉：时间只在被
 * 推进时流动。
 */
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { type TranscriptState } from '@/features/conversation/model/transcript/transcript-types.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';

/** 与 `UserMessageCopy` 里那条同一个值。 */
const COPIED_MS = 1600;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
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
  const button = document.querySelector<HTMLElement>('[data-role="user"] [data-copy-user-message]');
  expect(button).not.toBeNull();
  return button as HTMLElement;
}

async function elapse(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

/**
 * 点一下，并把这一下引出的异步跑完（写剪贴板是个 promise）。
 *
 * 推进 0 毫秒不让时间流动，只把挂起的微任务放出去——这正是"点完立刻看按钮"该等的
 * 那一点点。
 */
async function clickCopy(): Promise<void> {
  fireEvent.click(copyButton());
  await elapse(0);
}

describe('复制用户消息', () => {
  it('复制出的是输入框文法，不是芯片上的显示名', async () => {
    const clipboard = stubClipboard();
    render(
      <TranscriptPane
        transcript={userTranscript('@skill{ai-nslide-skill} 制作一份 12 页的材料')}
        session={undefined}
      />,
    );

    await clickCopy();

    expect(clipboard.written).toEqual(['@skill{ai-nslide-skill} 制作一份 12 页的材料']);
  });

  it('文件与专家的标识和名字都留在剪贴板里', async () => {
    const clipboard = stubClipboard();
    render(
      <TranscriptPane
        transcript={userTranscript('@expert{local-claude-code|Claude Code} 读 @file{a1|notes.md}')}
        session={undefined}
      />,
    );

    await clickCopy();

    expect(clipboard.written).toEqual([
      '@expert{local-claude-code|Claude Code} 读 @file{a1|notes.md}',
    ]);
  });

  /** 换行也是原句的一部分：往返一圈之后它既不该消失，也不该翻倍。 */
  it('多行正文的换行原样带走', async () => {
    const clipboard = stubClipboard();
    render(
      <TranscriptPane
        transcript={userTranscript('@skill{research} 帮我做三件事：\n1. A\n2. B')}
        session={undefined}
      />,
    );

    await clickCopy();

    expect(clipboard.written).toEqual(['@skill{research} 帮我做三件事：\n1. A\n2. B']);
  });

  /**
   * 老日志里那句 `/research 你好` 屏幕上已经被补成芯片。剪贴板里若还是旧记法，
   * 复制出去的就不是屏幕上看见的那句话。
   */
  it('老日志的斜杠记法先归一，再进剪贴板', async () => {
    const clipboard = stubClipboard();
    render(<TranscriptPane transcript={userTranscript('/research 你好')} session={undefined} />);

    await clickCopy();

    expect(clipboard.written).toEqual(['@skill{research} 你好']);
  });

  it('写进去了才认，按钮上才有那一格', async () => {
    stubClipboard();
    render(<TranscriptPane transcript={userTranscript('你好')} session={undefined} />);

    await clickCopy();

    expect(copyButton().getAttribute('data-copied')).toBe('true');
  });

  /**
   * **对勾不能一直挂着。** 同一句话会被复制第二次、第三次；停在对勾上的那颗按钮，
   * 用户点完第二次不知道有没有生效。
   */
  it('已复制过一会儿自行复原', async () => {
    stubClipboard();
    render(<TranscriptPane transcript={userTranscript('你好')} session={undefined} />);

    await clickCopy();
    await elapse(COPIED_MS - 100);
    expect(copyButton().getAttribute('data-copied')).toBe('true');

    await elapse(200);
    expect(copyButton().getAttribute('data-copied')).toBe('false');
  });

  /**
   * **连点两次，计时从第二次重新起算。**
   *
   * 把状态写成布尔值时这一条是坏的：第二次写进去的 `true` 与当前值相等，React 跳过
   * 重渲染、effect 也就不重跑，第一次那个定时器仍在走——用户第二次点完只看见对勾闪
   * 一下。这里在第一次的窗口快到头时再点一次，然后跨过第一次的到期点。
   */
  it('第二次点击把对勾的计时重新起算', async () => {
    stubClipboard();
    render(<TranscriptPane transcript={userTranscript('你好')} session={undefined} />);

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
   * 骗人的"已复制"会让用户带着空剪贴板去粘贴。
   *
   * 先成功一次再让写入被拒：等的是那一格从 `true` 翻回 `false`。时间由假时钟掌着，
   * 所以这一翻只可能是写入失败造成的——自动复原还没到点。
   */
  it('写入被拒时把已复制收回去', async () => {
    const clipboard = stubClipboard();
    render(<TranscriptPane transcript={userTranscript('你好')} session={undefined} />);

    await clickCopy();
    expect(copyButton().getAttribute('data-copied')).toBe('true');

    clipboard.fail(true);
    await clickCopy();

    expect(copyButton().getAttribute('data-copied')).toBe('false');
  });

  /**
   * 非安全上下文的 webview 里 `navigator.clipboard` 整个不在。
   *
   * 同样先成功一次：只断言"点完还是 `false`"没有区分力——那本来就是初始值，按钮整个
   * 没接上也照样绿。
   */
  it('根本没有剪贴板时，点它不炸也不谎报', async () => {
    stubClipboard();
    render(<TranscriptPane transcript={userTranscript('你好')} session={undefined} />);

    await clickCopy();
    expect(copyButton().getAttribute('data-copied')).toBe('true');

    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
    await clickCopy();

    expect(copyButton().getAttribute('data-copied')).toBe('false');
  });

  /**
   * **谁先决议不由点击顺序说了算。**
   *
   * 写剪贴板是个 promise。先点那一次若后决议，它的结果会盖掉后点那一次——屏幕上
   * 表现为"刚点完的这一下没生效"。这里让第二次先成功、第一次后失败，那次迟到的失败
   * 必须被丢掉。
   */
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
    render(<TranscriptPane transcript={userTranscript('你好')} session={undefined} />);

    fireEvent.click(copyButton());
    fireEvent.click(copyButton());
    settle[1]?.(true);
    await elapse(0);
    expect(copyButton().getAttribute('data-copied')).toBe('true');

    settle[0]?.(false);
    await elapse(0);

    expect(copyButton().getAttribute('data-copied')).toBe('true');
  });

  /** 历史会话没有时刻（协议里没有"用户消息"事件），那一行不能因此整格消失。 */
  it('没有时刻的历史消息照样复制得走', async () => {
    const clipboard = stubClipboard();
    render(
      <TranscriptPane transcript={userTranscript('@skill{research} 你好')} session={undefined} />,
    );

    await clickCopy();

    expect(clipboard.written).toEqual(['@skill{research} 你好']);
  });

  it('有时刻时复制与时刻在同一行', () => {
    render(
      <TranscriptPane transcript={userTranscript('你好', 1_757_000_000_000)} session={undefined} />,
    );

    expect(
      copyButton().closest('[data-user-actions="true"]')?.querySelector('time'),
    ).not.toBeNull();
  });

  /**
   * **一句话都没有就别摆这颗按钮。** 点下去只会把用户剪贴板里原有的东西换成空串，
   * 而屏幕上只表现为一个对勾——净损失，且没有任何一处说得出发生了什么。
   */
  it('空消息不摆复制按钮', () => {
    render(<TranscriptPane transcript={userTranscript('   ')} session={undefined} />);

    expect(document.querySelector('[data-role="user"] [data-copy-user-message]')).toBeNull();
  });
});
