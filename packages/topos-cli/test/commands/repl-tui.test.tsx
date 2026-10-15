/**
 * 界面宿主：**按键真的接上了循环**（tasks 4.1 / 4.2 / 4.3）。
 *
 * 这里不测状态机的迁移表（那在 `repl/interrupt.test.ts`），测的是只有真按一次
 * 才验得出来的事：按下去之后，**循环那一侧发生了什么**——中断源被通知了没有、
 * 在等的那次读被唤醒了没有、输入框还能不能接着打字。
 *
 * 渲染宿主注入 `ink-testing-library`，因此这一切在没有 TTY 的进程里也跑得动。
 */
import { describe, expect, it } from 'vitest';
import { render } from 'ink-testing-library';
import type { ReactElement } from 'react';

import { mountReplUi } from '@/commands/repl-tui.js';
import type { ReplUi } from '@/commands/repl-tui.js';

const FACTS = {
  sessionId: 'sess-1',
  workspaceId: 'ws-1',
  modelName: 'model-1',
  branch: 'main',
  cwd: '~/code',
};

interface Harness {
  readonly ui: ReplUi;
  readonly frame: () => string;
  readonly type: (text: string) => void;
  readonly unmount: () => void;
}

function mount(options: { readonly now?: () => number } = {}): Harness {
  let view: ReturnType<typeof render> | undefined;
  const ui = mountReplUi({
    productName: 'Topos',
    version: '0.0.0-test',
    ascii: true,
    settings: { scope: 'cache-included', window: undefined },
    facts: () => FACTS,
    intervalMs: 5,
    ...(options.now === undefined ? {} : { now: options.now }),
    render: (node: ReactElement) => {
      view = render(node);
      return {
        rerender: (next: ReactElement) => view?.rerender(next),
        unmount: () => view?.unmount(),
      };
    },
  });
  return {
    ui,
    frame: () => view?.lastFrame() ?? '',
    type: (text) => view?.stdin.write(text),
    unmount: () => ui.unmount(),
  };
}

/**
 * 让渲染循环跑几拍。
 *
 * **它只用来"推进"，不用来"确认"**：要确认某件事发生了，就去等那件事本身
 * （见 `pressUntilAnswered`）。睡固定毫秒数然后往里打字，在负载下会打空。
 */
async function settle(ms = 80): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * 一直按，直到那一方真的收到答案。
 *
 * **不能"睡 80ms 再按一次就完事"**。那 80ms 赌的不是 ink——ink 初次挂载的
 * effect 是同步 flush 的，订阅在 `render()` 返回时就装好了。赌的是**审批面板
 * 自己的 `useInput`**：`prompt-opened` 不在 `urgentOf` 名单里（`repl-app.tsx`），
 * 要过 `intervalMs` 的合并闸 → setState → 二次 render → passive effect 才装上。
 * 在那之前 `ReplInput` 还是活的，按下去的键落进**输入框草稿**。
 *
 * 实测（空载，从 `onEvent` 起算）：t≈17ms 面板已画出，按下去仍打空；t≈22ms 才通。
 * 所以也**不能拿"帧上画出来了"当判据**——那一帧比订阅早约 5ms，据此立刻按下去
 * 反而必然打空（这条先写错过一版）。全仓并行跑覆盖率时 80ms 的余量赌输过两次，
 * 用例挂到 30 秒超时，而报出来的是一句关于通道的错。
 *
 * 唯一说得清的判据是**答案回来了没有**，按不到就再按。
 *
 * **代价要说清**：这样就测不出"按一次就够"了。那条语义由 `render/prompt.test.tsx`
 * 守着（写一次键，断言 `answers` 恰好一项）。
 *
 * **只对惰性键安全**：多按的几下会落进输入框草稿，'d' 这类无副作用；换成 `q`
 * 或自由输入型 prompt 就会真的改变答案，那时得另想判据。
 */
async function pressUntilAnswered<T>(
  type: (text: string) => void,
  key: string,
  pending: Promise<T>,
  budgetMs = 10_000,
): Promise<T> {
  let settled = false;
  // **失败也要置位**：不置的话循环空转到 budget，抛一句"一直没等到应答"
  // 把真正的错因盖掉，而这个派生 promise 在抛出路径上还没有 handler。
  const answer = pending.then(
    (value) => {
      settled = true;
      return value;
    },
    (error: unknown) => {
      settled = true;
      throw error;
    },
  );
  const started = Date.now();
  while (!settled) {
    type(key);
    if (Date.now() - started > budgetMs) {
      throw new Error(`按了 ${key} 一直没等到应答`);
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 25);
    });
  }
  return answer;
}

/** Ctrl+C 的字节。 */
const CTRL_C = '';

describe('输入端：界面给循环喂行', () => {
  it('敲进去的一行原样交给在等的那次读', async () => {
    const harness = mount();
    const line = harness.ui.readLine();

    harness.type('干活');
    await settle();
    harness.type('\r');

    await expect(line).resolves.toBe('干活');
    harness.unmount();
  });

  it('没有人在等的时候敲回车不会丢进黑洞——界面说清了这一轮还在跑', async () => {
    const harness = mount();

    harness.ui.onTurnStart('上一句');
    harness.type('插一句');
    await settle();
    harness.type('\r');
    await settle();

    expect(harness.frame()).toContain('还在跑');
    harness.unmount();
  });

  it('收场之后再读一次立刻得到"没有下一行"，而不是永远等下去', async () => {
    const harness = mount();

    harness.unmount();

    await expect(harness.ui.readLine()).resolves.toBeUndefined();
  });
});

describe('中断只掐当前轮（tasks 4.1）', () => {
  it('一轮在跑时按下中断：中断源被通知，且那次读没有被收场', async () => {
    const harness = mount();
    let aborts = 0;
    harness.ui.interrupt.subscribe(() => {
      aborts += 1;
    });
    harness.ui.onTurnStart('干活');

    harness.type(CTRL_C);
    await settle();

    expect(aborts).toBe(1);
    expect(harness.frame()).toContain('中止这一轮');
    harness.unmount();
  });

  it('中断之后输入框重新可用：这一轮收了，下一句照样说得出去', async () => {
    const harness = mount();
    harness.ui.onTurnStart('干活');
    harness.type(CTRL_C);
    await settle();
    harness.ui.onTurnEnd();

    const next = harness.ui.readLine();
    harness.type('下一句');
    await settle();
    harness.type('\r');

    await expect(next).resolves.toBe('下一句');
    harness.unmount();
  });

  it('一轮在跑时连按两次中断也不会结束这场对话', async () => {
    const harness = mount();
    let aborts = 0;
    harness.ui.interrupt.subscribe(() => {
      aborts += 1;
    });
    harness.ui.onTurnStart('干活');

    harness.type(CTRL_C);
    await settle();
    harness.type(CTRL_C);
    await settle();
    harness.ui.onTurnEnd();

    expect(aborts).toBe(2);
    // 还能接着说：这场对话没被那两下带走。
    const next = harness.ui.readLine();
    harness.type('还在');
    await settle();
    harness.type('\r');
    await expect(next).resolves.toBe('还在');
    harness.unmount();
  });
});

describe('连按两次才退出（tasks 4.2）', () => {
  it('空闲时按一次只给提示，那次读**仍然在等**', async () => {
    const harness = mount();
    const line = harness.ui.readLine();
    let settled = false;
    void line.then(() => {
      settled = true;
    });

    harness.type(CTRL_C);
    await settle();

    expect(harness.frame()).toContain('再按一次');
    expect(settled).toBe(false);
    harness.unmount();
  });

  it('紧接着的第二次才收场，那次读以"没有下一行"落定', async () => {
    const harness = mount();
    const line = harness.ui.readLine();

    harness.type(CTRL_C);
    await settle();
    harness.type(CTRL_C);

    await expect(line).resolves.toBeUndefined();
    harness.unmount();
  });

  it('中间打了别的字就撤防：隔着一句话的两次中断不是连按', async () => {
    const harness = mount();
    const line = harness.ui.readLine();
    let settled = false;
    void line.then(() => {
      settled = true;
    });

    harness.type(CTRL_C);
    await settle();
    harness.type('打点字');
    await settle();
    harness.type(CTRL_C);
    await settle();

    expect(settled).toBe(false);
    expect(harness.frame()).toContain('再按一次');
    harness.unmount();
  });

  it('隔了太久的第二次也不算连按——判据用注入的时钟，不看真实时间', async () => {
    let clock = 1_700_000_000_000;
    const harness = mount({ now: () => clock });
    const line = harness.ui.readLine();
    let settled = false;
    void line.then(() => {
      settled = true;
    });

    harness.type(CTRL_C);
    await settle();
    clock += 60_000;
    harness.type(CTRL_C);
    await settle();

    expect(settled).toBe(false);
    /*
     * **正向断言不能省**：只断"没有收场"的话，两次 CTRL_C 全打空它照样绿——
     * 变异检验实测（`harness.type` 换成空操作，全文件 14 条杀掉 9 条，用键的
     * 用例里只有这一条活下来）。提示还在，才说明那两下真的到了。
     */
    expect(harness.frame()).toContain('再按一次');
    harness.unmount();
  });
});

describe('输出端：命令回执走界面，不走标准输出', () => {
  it('斜杠命令的输出变成界面上的一条，且能回看', async () => {
    const harness = mount();

    harness.ui.io.out('已归档会话 sess-1');
    await settle();

    expect(harness.frame()).toContain('已归档会话 sess-1');
    harness.unmount();
  });

  it('错误也进界面，且与普通回执不是同一种呈现', async () => {
    const harness = mount();

    harness.ui.io.out('普通回执');
    harness.ui.io.err('这一轮没跑起来');
    await settle();

    const frame = harness.frame();
    const infoLine = (
      frame.split('\n').find((line) => line.includes('普通回执')) ?? ''
    ).trimStart();
    const errorLine = (
      frame.split('\n').find((line) => line.includes('没跑起来')) ?? ''
    ).trimStart();
    expect(errorLine).not.toBe(infoLine);
    // 次要行有 gutter，首列可能是空格；区分靠 trim 后的级别符号，不靠绝对列 0。
    expect(errorLine.slice(0, 1)).not.toBe(infoLine.slice(0, 1));
    harness.unmount();
  });

  it('横幅上有产品名、版本与会话事实——它们是会话的元信息，不是对话内容', async () => {
    const harness = mount();
    await settle();

    const frame = harness.frame();
    expect(frame).toContain('Topos');
    expect(frame).toContain('0.0.0-test');
    expect(frame).toContain(FACTS.sessionId);
    harness.unmount();
  });
});

describe('应答通道', () => {
  it('界面上按下的答案回到问的那一方手里', async () => {
    const harness = mount();
    const asked = harness.ui.onPrompt({
      id: 'p1',
      body: {
        kind: 'approval',
        boundary: {
          kind: 'path-outside',
          subject: '/etc/hosts',
          detail: undefined,
          access: 'write',
          enforcedBy: 'policy',
        },
        toolName: 'bash',
        callId: 'c1',
      },
    });
    harness.ui.onEvent({
      kind: 'prompt-opened',
      prompt: {
        id: 'p1',
        body: {
          kind: 'approval',
          boundary: {
            kind: 'path-outside',
            subject: '/etc/hosts',
            detail: undefined,
            access: 'write',
            enforcedBy: 'policy',
          },
          toolName: 'bash',
          callId: 'c1',
        },
      },
    });
    await expect(pressUntilAnswered(harness.type, 'd', asked)).resolves.toEqual({
      kind: 'approval',
      choice: 'reject',
    });
    harness.unmount();
  });
});
