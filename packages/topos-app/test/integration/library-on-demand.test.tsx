/**
 * **开场不拉那三万行产物。**
 *
 * ## 用户报的现象
 *
 * 「历史任务较多的情况下，重启应用后打开页面，卡顿明显。」这是其中的第二笔账
 * （第一笔是历史回放，见 `attach-current-only.test.tsx`）。
 *
 * ## 根因
 *
 * `loadWorkspaceScope` 开场无条件拉一次**全量**产物（`library.search-all` 不带任何
 * 条件）。实测一台真实机器上那一次应答是 **32532 行、13.4 MB**：一次主线程 JSON
 * 解析，外加一份三万条的数组常驻 React 状态。
 *
 * 而那份全量在开场**没有任何消费者**：
 *
 *  - 转录与输入区要的是「当前这条会话产出了什么」（`sessionArtifactsOf`），几条；
 *  - 资料库那一页**进页时本来就会自己重拉一次**（`AppLibrary` 挂载时 `onKindChange('')`），
 *    所以开场拉的那份连它都用不上——用户点进去看到的从来就不是这一份。
 *
 * （三万这个数字本身另有成因：约定输出目录是递归全收的，模型在 `out/` 里跑了个前端
 * 工程，一次构建就把 `dist/` 与依赖整个灌了进来。那是收录侧的口径，不在这条修复里。）
 *
 * ## 判据
 *
 * 落在**发出去的 RPC 及其参数**上：开场那一问必须消失，而当前会话那一问必须带着
 * `sessionId`。不带的话宿主照旧答三万行，且不会报任何错。
 */
import { cleanup, render, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

/*
 * **`LibraryPane` 在顶层静态引入，不在测试体内 `await import`。**
 *
 * 动态引入那一版是 flaky 的：八轮里红三轮，且症状是**测试超时**而不是断言失败——
 * `await import('@/AppLibrary.js')` 会在计时开始之后现转换整张模块图（antd 的表格、
 * markdown、一串 CSS module），偶尔吃满二十秒的 `testTimeout`，而屏幕上一个断言错
 * 都看不到。改成顶层之后同样条件下十三轮全绿。
 *
 * 记在这里是因为这个坑与被测对象毫无关系，下一个人照着"别处也是动态引入的"抄回去
 * 会原样复发。
 */
import { loadWorkspaceScope } from '@/app/composition/host-commands.js';
import { SESSION_FILE_LIMIT, useSessionFiles } from '@/app/composition/use-session-files.js';
import { pluginCatalogRowsOf } from '@/features/capabilities/data/index.js';
import { FILE_OWNER } from '@/../test/fixtures/file-frames';
import { LibraryPane } from '@/features/library/ui/AppLibrary.js';

import { createFakeHost, FAKE_FILE_CATALOG, FAKE_FILE_METHODS } from '../fake-host.js';

const NO_SOURCES = pluginCatalogRowsOf([]);

afterEach(cleanup);

type Call = { method: string; params?: Record<string, unknown> | undefined };

function methodsOf(host: ReturnType<typeof createFakeHost>): readonly string[] {
  return host.calls.map((call: Call) => call.method);
}

const pluginAwareHost = createFakeHost;

describe('打开一个工作区', () => {
  it('不拉全量产物——开场那份三万行的表没有任何消费者', async () => {
    const host = pluginAwareHost();

    await loadWorkspaceScope(host, 'w', () => undefined);

    expect(methodsOf(host)).not.toContain('library.search-all');
  });

  it('别的东西照常拉——收窄的只是资料库那一样', async () => {
    const host = pluginAwareHost();

    await loadWorkspaceScope(host, 'w', () => undefined);

    for (const method of ['session.list', 'expert.list']) {
      expect(methodsOf(host)).toContain(method);
    }
  });
});

describe('当前打开的那条会话', () => {
  it('只问它自己那几份文件，且带着 owner 与会话问登记的来源', async () => {
    const host = createFakeHost();

    renderHook(() => {
      useSessionFiles(host, FAKE_FILE_CATALOG, 'a', () => undefined);
    });

    await waitFor(() => {
      expect(host.calls).toContainEqual({
        method: 'plugin.call',
        params: {
          pluginId: FILE_OWNER,
          method: FAKE_FILE_METHODS.list,
          // 上限一起带过去：按会话筛之后仍可能是几万条（实测一条会话 61,094 件）。
          params: { sessionId: 'a', limit: SESSION_FILE_LIMIT },
        },
      });
    });
  });

  it('拉回来的交给上层落进状态——只发请求不落状态，转录里那几份文件不会出现', async () => {
    const host = createFakeHost();
    const actions: string[] = [];

    renderHook(() => {
      useSessionFiles(host, FAKE_FILE_CATALOG, 'a', (action) => {
        actions.push(action.type);
      });
    });

    await waitFor(() => {
      expect(actions).toContain('hydrate');
    });
  });

  /**
   * **被上限截掉了几件，这个数必须一路落到状态里。**
   *
   * 转录顶上那句「共 N 份，此处显示最近 M 份」是从它算出来的。这一格漏了的形态是：
   * 请求带着上限发出去了、宿主也如实截了、屏幕上却一个字都没有——用户看到的是产物
   * 凭空少了一批，而那与"根本没生成"长得一模一样。
   */
  it('宿主截掉了几件，那个数落进状态', async () => {
    const host = createFakeHost();
    const original = host.call.bind(host);
    host.call = async (method, params) =>
      method === 'plugin.call' && params?.method === FAKE_FILE_METHODS.list
        ? { items: [], total: 61_094 }
        : original(method, params);
    const omitted: (number | undefined)[] = [];

    renderHook(() => {
      useSessionFiles(host, FAKE_FILE_CATALOG, 'a', (action) => {
        omitted.push(action.filesOmitted);
      });
    });

    await waitFor(() => {
      expect(omitted).toEqual([61_094]);
    });
  });

  /**
   * **切回来也要再问一次。** 这一问答的是"这条会话产出了什么"，而状态里此刻装的是
   * 上一条会话的那一份——按"问过就不再问"去重的话，切回去看到的是别人的产物，或者
   * 干脆一件都没有。这一问只有几行，重复的代价远小于答错。
   */
  it('切走再切回来，重新问一次', async () => {
    const host = createFakeHost();
    const view = renderHook(
      ({ id }: { id: string | null }) => {
        useSessionFiles(host, FAKE_FILE_CATALOG, id, () => undefined);
      },
      { initialProps: { id: 'a' as string | null } },
    );

    view.rerender({ id: 'b' });
    view.rerender({ id: 'a' });

    await waitFor(() => {
      const asked = host.calls
        .filter(
          (call: Call) =>
            call.method === 'plugin.call' && call.params?.method === FAKE_FILE_METHODS.list,
        )
        .map(
          (call: Call) => (call.params?.params as Record<string, unknown> | undefined)?.sessionId,
        );
      expect(asked).toEqual(['a', 'b', 'a']);
    });
  });

  it('目录里一份文件来源都没有时不问任何插件，只把表清空', async () => {
    const host = createFakeHost();
    const actions: unknown[] = [];

    renderHook(() => {
      useSessionFiles(host, NO_SOURCES, 'a', (action) => {
        actions.push(action);
      });
    });

    await waitFor(() => {
      expect(actions).toEqual([{ type: 'hydrate', files: [], filesOmitted: 0 }]);
    });
    expect(methodsOf(host)).toEqual([]);
  });

  it('还没选中任何一条时一句都不问', () => {
    const host = createFakeHost();

    renderHook(() => {
      useSessionFiles(host, FAKE_FILE_CATALOG, null, () => undefined);
    });

    expect(methodsOf(host)).toEqual([]);
  });
});

/**
 * **资料库那一页得等得到晚到的那条能力。**
 *
 * 这一条是上面那笔改动逼出来的既有缺陷。`LibraryPane` 进页时问一次宿主，而那个
 * effect 的依赖是空数组——挂载那一刻 `onKindChange` 常常还没有：它来自
 * `libraryHandlers(props.actions)`，而 `actions` 要等 `openedWorkspaceId` 就位
 * （`use-host-actions.ts`），也就是要等启动那几问走完。
 *
 * 从前看不出来，是因为**开场那次全量拉取顺手把表填上了**。那一次拿掉之后，启动后
 * 直接落在资料库页的用户看到的是一页空白，而且再也不会有请求发出去——他只能自己
 * 去点一下筛选。
 *
 * 判据是「问过没有」，依赖是**有没有这条能力**而不是那个函数的身份：后者每次父组件
 * 渲染都是新的，依赖它等于把每一次重画变成一次新请求。
 */
describe('资料库那一页', () => {
  it('挂载时还没有这条能力，等它到了要补问一次', async () => {
    const asked: string[] = [];
    const view = render(<LibraryPane items={[]} />);

    view.rerender(
      <LibraryPane
        items={[]}
        onKindChange={(kind) => {
          asked.push(kind);
        }}
      />,
    );

    await waitFor(() => {
      expect(asked).toEqual(['']);
    });
  });

  it('之后每次重画不再重复问——那会把每一次渲染变成一次请求', async () => {
    const asked: string[] = [];
    const onKindChange = (kind: string): void => {
      asked.push(kind);
    };
    const view = render(<LibraryPane items={[]} onKindChange={onKindChange} />);

    // 每次都换一个新的函数身份，照着 `libraryHandlers` 的产线形态来。
    view.rerender(
      <LibraryPane
        items={[]}
        onKindChange={(kind) => {
          asked.push(kind);
        }}
      />,
    );
    view.rerender(
      <LibraryPane
        items={[]}
        onKindChange={(kind) => {
          asked.push(kind);
        }}
      />,
    );

    await waitFor(() => {
      expect(asked).toEqual(['']);
    });
  });
});
