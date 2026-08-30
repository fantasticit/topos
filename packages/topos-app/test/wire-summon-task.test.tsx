/**
 * **接线检查：点「召唤」＝开一个新任务、把他召到那一个上、并把开场白填进输入框。**
 *
 * 用户的原话：「点击召唤，应该建立新任务，并带入 json 中指示的 `quickPrompts`
 * 中的 zh」。这三件事各有一个**不会报错**的坏形态，因此各钉一条：
 *
 *  1. **没真建**：召唤落在当前那条会话上——用户在 A 里召唤 B，A 的历史被另一个人格
 *     接管，而屏幕上只是多了一枚芯片；
 *  2. **建了但发错**：`@topos/plugin-subagent.select` 带着旧会话的标识发出去，新任务空着；
 *  3. **话没带进去**：开场白只存在状态里，输入框里一个字都没有——用户点完只看到一枚
 *     芯片，读不出他刚点的那句话去哪了。
 *
 * 第 4 条守的是宿主新加的那道闸（`assertSummonCapable`）：关掉 `team` 能力块时召唤
 * 专家团会被拒（`SUMMON_NEEDS_CAPABILITY`）。那句话是**可行动的提示**（要去开哪一格），
 * 吞掉它的现象是"点了召唤，什么都没发生"。
 */
import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/App.js';
import { initialState } from '@/app-state.js';

import { createFakeHost } from './fake-host.js';

afterEach(() => {
  cleanup();
});

type FakeHost = ReturnType<typeof createFakeHost>;

async function waitUntil(predicate: () => boolean): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > 5_000) {
      throw new Error('等待条件超时');
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 10);
    });
  }
}

const DESIGNER = {
  kind: 'expert',
  id: 'ui-designer',
  lead: 'UI Designer',
  profession: '界面设计师',
  displayName: '像素君',
  displayDescription: '帮你把想法画成界面',
  tags: ['设计'],
  quickPrompts: ['帮我画一个登录页'],
  members: [],
  skills: ['ui-designer/figma'],
  source: 'package',
};

/** 用户此刻正开着的那一条。**召唤不许落在它上面。** */
const OLD_SESSION = 'session-already-open';

function stub(host: FakeHost, rows: Readonly<Record<string, unknown>>): FakeHost {
  const answers: Record<string, unknown> = {
    'workspace.list': [{ id: 'main', name: 'main' }],
    'session.list': [{ sessionId: OLD_SESSION, workspaceId: 'main', phase: 'idle' }],
    '@topos/plugin-subagent.list': { experts: [DESIGNER], teams: [] },
    '@topos/plugin-subagent.current': { summoned: null },
    '@topos/plugin-subagent.select': { summoned: { kind: 'expert', id: 'ui-designer' } },
    ...rows,
  };
  const original = host.call.bind(host);
  host.call = async (method, params) => {
    const reply = await original(method, params);
    if (!(method in answers)) {
      return reply;
    }
    const canned = answers[method];
    if (canned instanceof Error) {
      throw canned;
    }
    return canned;
  };
  return host;
}

/** 走到详情弹窗里那条通栏跟前。**按 `data-*` 定位，不按文案。** */
async function openSummonButton(
  user: ReturnType<typeof userEvent.setup>,
  id = 'ui-designer',
): Promise<void> {
  await waitUntil(
    () => document.querySelector('[data-node-key="@topos/plugin-subagent:catalog"]') !== null,
  );
  await user.click(document.querySelector('[data-node-key="@topos/plugin-subagent:catalog"]')!);
  await waitUntil(() => document.querySelector(`[data-summon-card="${id}"]`) !== null);
  await user.click(document.querySelector(`[data-summon-card="${id}"]`)!);
  await waitUntil(() => document.querySelector(`[data-summon-do="${id}"]`) !== null);
}

function mount(host: FakeHost) {
  return render(
    <App
      bridge={host}
      initial={{ ...initialState(), route: 'connectors', currentSessionId: OLD_SESSION }}
    />,
  );
}

describe('召唤＝新建任务', () => {
  it('点召唤真去建了一条会话，不是在当前这条上换个人格', async () => {
    const user = userEvent.setup();
    const host = stub(createFakeHost(), {});
    mount(host);

    await openSummonButton(user);
    await user.click(document.querySelector('[data-summon-do="ui-designer"]')!);
    await waitUntil(() => host.calls.some((one) => one.method === 'session.create'));

    expect(host.calls.filter((one) => one.method === 'session.create').length).toBe(1);
  });

  it('@topos/plugin-subagent.select 落在新建的那一条上，不是用户原来开着的那条', async () => {
    const user = userEvent.setup();
    const host = stub(createFakeHost(), {});
    mount(host);

    await openSummonButton(user);
    await user.click(document.querySelector('[data-summon-do="ui-designer"]')!);
    await waitUntil(() => host.calls.some((one) => one.method === '@topos/plugin-subagent.select'));

    const select = host.calls.find((one) => one.method === '@topos/plugin-subagent.select');
    expect(select?.params?.id).toBe('ui-designer');
    expect(select?.params?.sessionId).not.toBe(OLD_SESSION);
    // 空着也不行：那等于"发给了谁"这个问题没有答案。
    expect(String(select?.params?.sessionId ?? '')).not.toBe('');
  });

  it('quickPrompts 第一条真进了输入框——只存在状态里的那一句用户看不见', async () => {
    const user = userEvent.setup();
    const host = stub(createFakeHost(), {});
    mount(host);

    await openSummonButton(user);
    await user.click(document.querySelector('[data-summon-do="ui-designer"]')!);

    await waitUntil(() =>
      (document.querySelector('[data-composer-input]')?.textContent ?? '').includes(
        '帮我画一个登录页',
      ),
    );
    expect(document.querySelector('[data-composer-input]')?.textContent).toContain(
      '帮我画一个登录页',
    );
    /*
     * **草稿也得跟着落。** 真正提交出去的是它（表单里那格 hidden input 与
     * `buildPayload` 读的都是同一份），只动编辑器的话用户看得见那句话、按下发送却
     * 发出一片空白——而屏幕上完全看不出区别。
     */
    await waitUntil(
      () =>
        (document.querySelector('input[name="text"]') as HTMLInputElement | null)?.value ===
        '帮我画一个登录页',
    );
    expect((document.querySelector('input[name="text"]') as HTMLInputElement | null)?.value).toBe(
      '帮我画一个登录页',
    );
  });

  /**
   * 一个 `quickPrompts` 都没写的包实测有。**那时任务照建，只是不带话**——不建的话
   * 用户点了召唤什么都没发生，他分不清是包没写开场白还是召唤坏了。
   */
  it('包里一句开场白都没写：任务照建、召唤照发，只是输入框空着', async () => {
    const user = userEvent.setup();
    const host = stub(createFakeHost(), {
      '@topos/plugin-subagent.list': { experts: [{ ...DESIGNER, quickPrompts: [] }], teams: [] },
    });
    mount(host);

    await openSummonButton(user);
    await user.click(document.querySelector('[data-summon-do="ui-designer"]')!);
    await waitUntil(() => host.calls.some((one) => one.method === '@topos/plugin-subagent.select'));

    expect(host.calls.filter((one) => one.method === 'session.create').length).toBe(1);
    expect(document.querySelector('[data-composer-input]')?.textContent ?? '').toBe('');
  });

  /**
   * **新任务没建成时一个召唤都不许发。**
   *
   * 这是第 1 条的另一半：建失败时 `state` 里那条当前会话一个字没变，硬发下去就正好
   * 落回用户原来开着的那一条——他在 A 里点了召唤 B，A 的历史被另一个人格接管，
   * 而屏幕上只是多了一枚芯片。
   */
  it('会话没建成时不发召唤，且失败原因说得出来', async () => {
    const user = userEvent.setup();
    const host = stub(createFakeHost(), {
      'session.create': new Error('工作区目录不可写。'),
    });
    mount(host);

    await openSummonButton(user);
    await user.click(document.querySelector('[data-summon-do="ui-designer"]')!);
    await waitUntil(() => document.querySelector('[data-submit-error]') !== null);

    expect(host.calls.some((one) => one.method === '@topos/plugin-subagent.select')).toBe(false);
    expect(document.querySelector('[data-submit-error]')?.textContent).toContain('目录不可写');
  });

  /**
   * 宿主那道能力闸（`assertSummonCapable`）拒了这一次召唤。**那句话要说给用户听**：
   * 它不是"本机没有 xxx"那类不可行动的断言，它明说了要去开哪一格。
   */
  it('宿主以 SUMMON_NEEDS_CAPABILITY 拒了时，那句话出现在界面上而不是被吞掉', async () => {
    const user = userEvent.setup();
    const refused = Object.assign(new Error('专家团要靠派活才能干活，请先打开那一块。'), {
      data: { code: 'SUMMON_NEEDS_CAPABILITY' },
    });
    const host = stub(createFakeHost(), { '@topos/plugin-subagent.select': refused });
    mount(host);

    await openSummonButton(user);
    await user.click(document.querySelector('[data-summon-do="ui-designer"]')!);

    await waitUntil(() => document.querySelector('[data-submit-error]') !== null);
    expect(document.querySelector('[data-submit-error]')?.textContent).toContain('请先打开那一块');
  });

  /**
   * **被拒之后留下的那个半完成状态，逐样钉住。**
   *
   * 这三件事的先后是裁决（`summonInNewTask`）：会话先建（同步落进 state）、开场白
   * 同步填进输入框，而召唤是**异步**的（`onSummon` 只置一个待落项，真正的
   * `@topos/plugin-subagent.select` 在效应里发）。于是被拒时屏幕上是：
   *
   *  - 一条**空的新会话**（已经建出来了）；
   *  - 一句**已经填好的开场白**；
   *  - 一句错误；
   *  - **没有芯片**——召唤真的没落下去，`useSummon` 把待落项撤回宿主报的那份（`null`）。
   *
   * 用户此刻按下发送，跑的是宿主缺省人格，而他刚点的是「召唤 UI 设计师」。
   *
   * **没有芯片是对的**（挂一枚指向一位其实没带上的专家才是那句零报错的谎），
   * 会话与开场白留着则是**一笔说得出口的欠账**：要收拾它得让「召唤落不下去」这个
   * 异步失败回到发起那一处，而 `onSummon` 按设计就是发射后不管的（它得能在会话还
   * 没建出来时先记下选择）。改成可等待的会把 `use-summon.ts` 那套用三次实测换来的
   * 待落项纪律整个翻掉，代价远大于这一笔。**因此这里先把现状钉住**：哪一天有人动了
   * 这三样中的任何一样，这条用例会说话，而不是靠人再发现一次。
   */
  it('被拒之后：会话已经建出来、开场白已经填好、而芯片没有——三样都钉住', async () => {
    const user = userEvent.setup();
    const refused = Object.assign(new Error('「团队」未启用。'), {
      data: { code: 'SUMMON_NEEDS_CAPABILITY' },
    });
    const host = stub(createFakeHost(), { '@topos/plugin-subagent.select': refused });
    mount(host);

    await openSummonButton(user);
    await user.click(document.querySelector('[data-summon-do="ui-designer"]')!);
    await waitUntil(() => document.querySelector('[data-submit-error]') !== null);

    // ① 新会话真的建出来了——那一步在召唤之前，且它成功了。
    expect(host.calls.filter((one) => one.method === 'session.create').length).toBe(1);
    // ② 开场白留在输入框里，而且**草稿也跟着**（真正提交出去的是它）。
    await waitUntil(
      () =>
        (document.querySelector('input[name="text"]') as HTMLInputElement | null)?.value ===
        '帮我画一个登录页',
    );
    expect(document.querySelector('[data-composer-input]')?.textContent).toBe('帮我画一个登录页');
    expect((document.querySelector('input[name="text"]') as HTMLInputElement | null)?.value).toBe(
      '帮我画一个登录页',
    );
    // ③ 一枚芯片都没有：召唤没落下去，界面不许假装它落下去了。
    expect(document.querySelector('[data-summon-chip]')).toBeNull();
  });
});
