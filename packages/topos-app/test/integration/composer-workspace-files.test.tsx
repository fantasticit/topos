/**
 * **用户放进工作区的文件，`@` 挑得到。**
 *
 * 这是缺陷本身那一条：`@` 的候选此前只来自**产物**记录，而 `uploads/` 目录从来没有
 * 一处读过它——手动放进去的挑不到，通过界面上传的同样挑不到（那条路只是当场插了个
 * 芯片）。修法是**第二类候选**，理由与取舍写在 `topos-host/src/workspace-files.ts`
 * 的文件头上。
 *
 * 端到端那一条**走真实通路**：假宿主只负责回一份控制面应答，此后 App → 状态 →
 * 输入框 → 选择器 → mention → 提交这一整条都是产线代码。特别地，用例**不直接喂
 * `files` 属性**——那样造出来的是一个假世界，而这个仓库刚因为那种用例栽过一次。
 *
 * 判据一律落在 `data-*` 与结构上，不断言文案（`topos/no-presentation-assertion`）。
 */
import { act, cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';

import { createFakeHost, FAKE_FILE_METHODS } from '../fake-host.js';

afterEach(() => {
  cleanup();
});

const DROPPED = 'uploads/我放进去的 报告.md';

interface Listing {
  readonly files: readonly {
    readonly path: string;
    readonly name: string;
    readonly bytes: number;
    readonly modifiedAt: number;
  }[];
  readonly truncated: boolean;
}

/**
 * 一个只在 `workspace.files` 上有自己意见的假宿主，其余照旧。
 *
 * 另外三条是**为了让引导页别挡在前面**：称呼、工作区、模型三样齐了 `missingSteps`
 * 才是空的（`onboarding-steps.ts`），否则那一屏会盖住输入框，敲进去的 `@` 落在它身上。
 */
function hostListing(listing: Listing | (() => Promise<Listing>)) {
  const host = createFakeHost();
  const original = host.call.bind(host);
  host.call = async (method, params) => {
    // **先走一遍原件**：记账在那里，绕过去的话 `host.calls` 里就看不到这一问。
    const fallback = await original(method, params);
    if (method === 'workspace.list') {
      return [{ id: 'main', name: 'main' }];
    }
    if (method === 'desktop.settings') {
      return { displayName: '用户' };
    }
    if (method === 'model.list') {
      return { currentId: 'p1', profiles: [{ id: 'p1', displayName: '本机', model: 'demo' }] };
    }
    if (method === 'workspace.files') {
      return typeof listing === 'function' ? await listing() : listing;
    }
    return fallback;
  };
  return host;
}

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

async function openAtMenu(): Promise<ReturnType<typeof userEvent.setup>> {
  const user = userEvent.setup();
  const input = await waitForComposerInput();
  input.focus();
  await user.keyboard('@');
  return user;
}

describe('工作区文件进 @ 选择器', () => {
  it('放进 uploads/ 的文件在选择器里出现，选中后提交的是那条相对路径', async () => {
    const host = hostListing({
      files: [{ path: DROPPED, name: '我放进去的 报告.md', bytes: 12, modifiedAt: 2 }],
      truncated: false,
    });
    render(<App bridge={host} initial={initialState()} />);

    const user = await openAtMenu();

    await waitFor(() => {
      expect(
        document.querySelector(`[data-file-section="workspace"] [data-file-id="${DROPPED}"]`),
      ).not.toBeNull();
    });
    // 候选真的是问出来的，不是本地攒的。
    expect(host.calls.some((entry) => entry.method === 'workspace.files')).toBe(true);

    await user.click(document.querySelector(`[data-file-id="${DROPPED}"]`)!);
    await waitFor(() => {
      expect(
        document.querySelector(`[data-mention-kind="file"][data-mention-id="${DROPPED}"]`),
      ).not.toBeNull();
    });

    await user.click(document.querySelector('[data-composer-send="send"]')!);
    await waitFor(() => {
      expect(host.calls.find((entry) => entry.method === 'session.submit')?.params?.text).toContain(
        `@file{${DROPPED}|我放进去的 报告.md}`,
      );
    });
  });

  it('别的会话的产物照旧滤掉，而工作区文件在同一屏上照旧在', async () => {
    const host = hostListing({
      files: [{ path: DROPPED, name: '我放进去的 报告.md', bytes: 12, modifiedAt: 2 }],
      truncated: false,
    });
    const original = host.call.bind(host);
    host.call = async (method, params) => {
      if (method === 'plugin.call' && params?.method === FAKE_FILE_METHODS.list) {
        return {
          total: 1,
          items: [
            {
              id: 'a-other',
              name: '别人的产物.md',
              kind: 'document',
              status: 'available',
              bytes: 3,
              createdAt: 1,
              mediaType: 'text/plain',
              sessionId: '另一条会话',
              workspaceId: 'main',
            },
          ],
        };
      }
      return original(method, params);
    };
    render(<App bridge={host} initial={initialState()} />);

    await openAtMenu();

    await waitFor(() => {
      expect(document.querySelector(`[data-file-id="${DROPPED}"]`)).not.toBeNull();
    });
    expect(document.querySelector('[data-file-id="a-other"]')).toBeNull();
  });

  it('目录里一个文件都没有时是空态，不是一条错误', async () => {
    const host = hostListing({ files: [], truncated: false });
    render(<App bridge={host} initial={initialState()} />);

    await openAtMenu();

    await waitFor(() => {
      expect(host.calls.some((entry) => entry.method === 'workspace.files')).toBe(true);
    });
    await waitFor(() => {
      expect(document.querySelector('[data-file-picker-empty]')).not.toBeNull();
    });
    expect(document.querySelector('[data-file-notice="failed"]')).toBeNull();
    expect(document.querySelector('[data-file-section="workspace"]')).toBeNull();
  });

  it('读不出来时摆的是失败提示，不是「没有文件」——两者必须分得开', async () => {
    const host = hostListing(() => Promise.reject(new Error('目录读不了')));
    render(<App bridge={host} initial={initialState()} />);

    await openAtMenu();

    await waitFor(() => {
      expect(document.querySelector('[data-file-notice="failed"]')).not.toBeNull();
    });
    expect(document.querySelector('[data-file-picker-empty]')).toBeNull();
  });

  it('列表被截断时把这件事摆出来，不假装完整', async () => {
    const host = hostListing({
      files: [{ path: DROPPED, name: '我放进去的 报告.md', bytes: 12, modifiedAt: 2 }],
      truncated: true,
    });
    render(<App bridge={host} initial={initialState()} />);

    await openAtMenu();

    await waitFor(() => {
      expect(document.querySelector('[data-file-notice="truncated"]')).not.toBeNull();
    });
  });

  it('每次打开选择器都重新问一次——用户刚在文件管理器里放进去的那一份要看得见', async () => {
    let round = 0;
    const host = hostListing(() => {
      round += 1;
      return Promise.resolve({
        files:
          round === 1
            ? []
            : [{ path: 'uploads/后放的.txt', name: '后放的.txt', bytes: 1, modifiedAt: 3 }],
        truncated: false,
      });
    });
    render(<App bridge={host} initial={initialState()} />);

    const user = await openAtMenu();
    await waitFor(() => {
      expect(document.querySelector('[data-file-picker-empty]')).not.toBeNull();
    });

    // 关掉选择器（`@` 后面跟一个空格就不再是搜索针了），再打开一次。
    await user.keyboard(' ');
    await waitFor(() => {
      expect(document.querySelector('[data-at-menu]')).toBeNull();
    });
    await user.keyboard('@');

    await waitFor(() => {
      expect(document.querySelector('[data-file-id="uploads/后放的.txt"]')).not.toBeNull();
    });
  });

  /**
   * **重新问的时候不清空手上那一份。**
   *
   * 清空的话，每打开一次选择器都会先闪一下「这里还没有文件」——而那正是这次要
   * 消灭的那句误导。判据落在「上一轮那一行还在、同时提示条是『正在读取』」上：
   * 只断前者的话，一个把重载改成清空的实现照样能过（第二轮回来之前用例就结束了）。
   */
  it('重新问的时候上一轮的行还摆着，不先闪一下空态', async () => {
    let release = (): void => undefined;
    let round = 0;
    const host = hostListing(() => {
      round += 1;
      if (round === 1) {
        return Promise.resolve({
          files: [{ path: DROPPED, name: '我放进去的 报告.md', bytes: 12, modifiedAt: 2 }],
          truncated: false,
        });
      }
      // 第二轮**挂住不回**：正是"正在重新读取"的那一刻。
      return new Promise<Listing>((resolve) => {
        release = () => {
          resolve({ files: [], truncated: false });
        };
      });
    });
    render(<App bridge={host} initial={initialState()} />);

    const user = await openAtMenu();
    await waitFor(() => {
      expect(document.querySelector(`[data-file-id="${DROPPED}"]`)).not.toBeNull();
    });

    await user.keyboard(' ');
    await waitFor(() => {
      expect(document.querySelector('[data-at-menu]')).toBeNull();
    });
    await user.keyboard('@');

    await waitFor(() => {
      expect(document.querySelector('[data-file-notice="loading"]')).not.toBeNull();
    });
    // 还在读，而上一轮那一行仍然在——两条同时成立才算这条规矩守住了。
    expect(document.querySelector(`[data-file-id="${DROPPED}"]`)).not.toBeNull();
    expect(document.querySelector('[data-file-picker-empty]')).toBeNull();
    release();
  });

  /**
   * **早发晚归的那一次不许盖掉后发先归的那一次。**
   *
   * 复现：按 `@`（请求 A，目录大、走得慢）→ 关掉 → 往目录里拖进一份新文件 →
   * 再按 `@`（请求 B，快）→ B 先回、新文件出现 → A 随后回来，把不含新文件的旧清单
   * 写回去。用户刚看见的那一行当着他的面消失，而状态一直是 `ready`。
   *
   * ## 这条用例的两处讲究
   *
   * **一、慢应答带一枚哨兵行，并断言它从未出现。** 只断「新行还在」是不够的：实现把旧
   * 应答整份写回去时，只要新行碰巧也在里面，那条断言照样通过。哨兵是**否定命题**唯一
   * 咬得住的抓手——它只可能来自 A，出现即证明 A 写进去了。
   *
   * **二、冲刷由 promise 自己驱动，不睡固定墙钟。** `await act(...)` 把 A 的 resolve
   * 连同它引发的所有 React 更新一次冲干净（CLAUDE.md：`setTimeout` 只许当轮询 tick）。
   * 睡 50ms 的写法在负载高时会在 A 还没冲刷完就断言，**序号逻辑被改坏也测不出来**，
   * 而这台机器上并行跑着十几个用例进程，正是那个条件。
   */
  it('先发的慢应答回来时不覆盖后发的快应答', async () => {
    const SENTINEL = 'uploads/只有慢应答才有的.txt';
    let releaseFirst = (): void => undefined;
    let round = 0;
    const host = hostListing(() => {
      round += 1;
      if (round === 1) {
        return new Promise<Listing>((resolve) => {
          releaseFirst = () => {
            resolve({
              files: [{ path: SENTINEL, name: '只有慢应答才有的.txt', bytes: 1, modifiedAt: 1 }],
              truncated: false,
            });
          };
        });
      }
      return Promise.resolve({
        files: [{ path: 'uploads/后放的.txt', name: '后放的.txt', bytes: 1, modifiedAt: 3 }],
        truncated: false,
      });
    });
    render(<App bridge={host} initial={initialState()} />);

    const user = await openAtMenu();
    await waitFor(() => {
      expect(host.calls.filter((entry) => entry.method === 'workspace.files')).toHaveLength(1);
    });

    await user.keyboard(' ');
    await waitFor(() => {
      expect(document.querySelector('[data-at-menu]')).toBeNull();
    });
    await user.keyboard('@');

    // 第二次（快的那一次）先回来，新文件出现在清单上。
    await waitFor(() => {
      expect(document.querySelector('[data-file-id="uploads/后放的.txt"]')).not.toBeNull();
    });

    // 现在第一次才回来。`act` 等的是它自己那条 promise，不是一段墙钟。
    await act(async () => {
      releaseFirst();
    });

    expect(document.querySelector(`[data-file-id="${SENTINEL}"]`)).toBeNull();
    expect(document.querySelector('[data-file-id="uploads/后放的.txt"]')).not.toBeNull();
  });

  /**
   * 名字里带 `{` `}` `|` 的那些**不摆进候选，但要说出口**：摆了就是邀请用户点一条
   * 会指向别处的路径（`serializeMention` 剥掉这三个字符，理由在 `workspace-files.ts`）；
   * 默默少几行，用户得到的又是那句「我明明放进去了」。
   */
  it('名字引用不了的那些不进候选，且屏幕上说得出为什么', async () => {
    const host = hostListing({
      files: [
        { path: 'uploads/设计稿{终版}.png', name: '设计稿{终版}.png', bytes: 3, modifiedAt: 4 },
        { path: DROPPED, name: '我放进去的 报告.md', bytes: 12, modifiedAt: 2 },
      ],
      truncated: false,
    });
    render(<App bridge={host} initial={initialState()} />);

    await openAtMenu();

    await waitFor(() => {
      expect(document.querySelector(`[data-file-id="${DROPPED}"]`)).not.toBeNull();
    });
    expect(document.querySelector('[data-file-id="uploads/设计稿{终版}.png"]')).toBeNull();
    expect(document.querySelector('[data-file-notice="unreferenceable"]')).not.toBeNull();
  });

  /**
   * **截断与「引用不了」是两件事，同时成立时两句都得说。**
   *
   * 从前 `truncated` 压过 `unreferenceable`，于是 `uploads/` 里超过 500 份文件的用户
   * ——恰恰是最可能在里面找不到东西的那个——永远看不到「有几份因名字引用不了」，
   * 会一直去找一份根本不会出现在清单上的文件。
   */
  it('既截断又有引用不了的名字时，两条提示都摆出来', async () => {
    const host = hostListing({
      files: [
        { path: 'uploads/设计稿{终版}.png', name: '设计稿{终版}.png', bytes: 3, modifiedAt: 4 },
        { path: DROPPED, name: '我放进去的 报告.md', bytes: 12, modifiedAt: 2 },
      ],
      truncated: true,
    });
    render(<App bridge={host} initial={initialState()} />);

    await openAtMenu();

    await waitFor(() => {
      expect(document.querySelector('[data-file-notice="truncated"]')).not.toBeNull();
    });
    expect(document.querySelector('[data-file-notice="unreferenceable"]')).not.toBeNull();
  });
});
