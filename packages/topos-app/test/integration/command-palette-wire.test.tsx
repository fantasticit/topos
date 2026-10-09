import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

afterEach(cleanup);

const SESSIONS = [
  {
    sessionId: 's1',
    workspaceId: 'w',
    phase: 'idle' as const,
    pendingRequests: [],
    title: '季度绩效评语汇总',
    createdAt: 100,
  },
];

/** 合成的通用文件来源（U15）：面板只经它取文件，带着 owner 问。 */
const FILE_SOURCE_ROW = {
  id: '@fixture/files',
  version: '1.0.0',
  digest: 'sha256:fixture-files',
  source: 'bundled',
  state: 'active',
  capability: { title: '文件夹具', description: '合成文件来源。', icon: null },
  controls: ['files.list', 'files.read', 'files.reveal'],
  surfaces: [],
  fileSources: [
    {
      id: 'files',
      title: '我的文件',
      list: 'files.list',
      read: 'files.read',
      reveal: 'files.reveal',
    },
  ],
};

function fakeBridge(options: { readonly searchFails?: boolean } = {}) {
  const call = vi.fn(async (method: string, params?: Record<string, unknown>) => {
    if (method === 'plugin.list') {
      return [FILE_SOURCE_ROW];
    }
    const controlMethod =
      method === 'plugin.call' && typeof params?.method === 'string' ? params.method : method;
    const listed = (params?.params ?? {}) as Record<string, unknown>;
    if (controlMethod === 'files.list' && listed.sessionId !== undefined) {
      return { items: [], total: 0 };
    }
    const here = controlMethod === 'files.list' && listed.workspaceId !== undefined;
    if (here && options.searchFails === true) {
      throw new Error('后台服务未响应');
    }
    if (method === 'session.list') {
      return SESSIONS;
    }
    if (method === 'workspace.list') {
      return [{ id: 'w', name: '绩效中台' }];
    }
    if (method === 'desktop.settings') {
      // 跳过起始引导：这几条用例守的是面板接线，不是第一次启动的那几屏。
      return { nameSkipped: true, workspaceId: 'w' };
    }
    if (method === 'model.list') {
      return { currentId: null, profiles: [] };
    }
    if (here) {
      /*
       * **单空间那一档不带 `workspaceId`**：来源可以不重复写出处，界面要自己把出处盖上，
       * 否则整批被范围过滤静默滤掉——这条用例守的就是那一下。
       */
      return {
        total: 1,
        items: [
          {
            id: 'a1',
            name: '绩效校准说明.md',
            bytes: 128,
            updatedAt: 1,
            mediaType: 'text/markdown',
            sessionId: 's1',
          },
        ],
      };
    }
    if (controlMethod === 'files.read') {
      /*
       * **别用 `btoa` 编中文**：它只吃 Latin-1，遇到中文抛 `InvalidCharacterError`，
       * 而这一条异常会被取内容那一路的 `void` 吞掉——面板收起、预览不出现、零报错。
       * 我曾据此判定"预览在这个入口打不开"并撤掉了一整条功能，是独立评审把中文换成
       * 英文、代码一字未动地推翻了那个结论。
       *
       * **答 `application/octet-stream` 是有意的**：这条路上 `previewModeOf` 只在
       * 媒体类型说不出话时才去看文件名（`library-preview.ts:146`）。答 `text/markdown`
       * 的话不论界面交出的是真行还是一个只有 id 的兜底桩，预览都是 markdown——
       * 那条断言就没有分水岭了。
       */
      return { mediaType: 'application/octet-stream', bytes: btoa('# calibration') };
    }
    if (controlMethod === 'files.list') {
      // 跨工作区那一档：来源**会**写出处，界面要原样用它（别拿当前工作区去查）。
      return {
        total: 1,
        items: [
          {
            id: 'a9',
            workspaceId: 'w-2',
            name: '别处的校准台账.md',
            bytes: 64,
            updatedAt: 2,
            mediaType: 'text/markdown',
            sessionId: 's9',
          },
        ],
      };
    }
    if (method === 'expert.list') {
      return [];
    }
    return { ok: true };
  });
  return {
    call,
    attach: vi.fn(),
    subscribe: () => () => undefined,
    close: vi.fn(),
    closed: new Promise<void>(() => undefined),
  };
}

it('命令面板接到了应用快捷键上', () => {
  render(<App initial={initialState()} />);
  fireEvent.keyDown(window, { code: 'KeyK', ctrlKey: true });
  expect(document.querySelector('[data-palette]')).not.toBeNull();
});

it('面板里选中一条任务并回车，应用真的切到那条任务上', async () => {
  const bridge = fakeBridge();
  render(
    <App bridge={bridge} initial={{ ...initialState(), workspaceId: 'w', sessions: SESSIONS }} />,
  );
  fireEvent.keyDown(window, { code: 'KeyK', ctrlKey: true });
  const input = document.querySelector('[data-palette-input]') as HTMLInputElement;
  fireEvent.change(input, { target: { value: '绩效' } });
  // 等那条任务真的出现在结果里再回车：抢在渲染之前按下去，回车执行的会是别的行。
  await waitFor(() =>
    expect(document.querySelector('[data-palette-row="task:s1"]')).not.toBeNull(),
  );
  fireEvent.keyDown(input, { key: 'Enter' });

  // 面板收起来了，且这一下真的把"当前任务"设上了——再唤起一次，归档命令不再是禁用的。
  fireEvent.animationEnd(document.querySelector('[data-palette]') as HTMLElement);
  expect(document.querySelector('[data-palette]')).toBeNull();
  fireEvent.keyDown(window, { code: 'KeyK', ctrlKey: true });
  const again = document.querySelector('[data-palette-input]') as HTMLInputElement;
  fireEvent.change(again, { target: { value: '>归档' } });
  await waitFor(() =>
    expect(
      document.querySelector('[data-palette-row="command:archive"]')?.getAttribute('data-disabled'),
    ).toBe('false'),
  );
});

it('面板打开时把当前工作区的产物拉进来——「我的文件」那一格不能只有当前任务那几件', async () => {
  const bridge = fakeBridge();
  render(
    <App bridge={bridge} initial={{ ...initialState(), workspaceId: 'w', sessions: SESSIONS }} />,
  );
  fireEvent.keyDown(window, { code: 'KeyK', ctrlKey: true });

  await waitFor(() =>
    expect(bridge.call).toHaveBeenCalledWith('plugin.call', {
      pluginId: FILE_SOURCE_ROW.id,
      method: 'files.list',
      params: { workspaceId: 'w', limit: 2000 },
    }),
  );

  /*
   * **断言必须落在"那一行画出来了"这一层。**
   *
   * 只断言 RPC 发出去过，区分力是零：宿主答的行不带出处，界面若不盖上，整批会被范围
   * 过滤静默滤掉——面板上那一格恒为 0，而 RPC 断言照样绿。第三轮的 bug 就是这么溜过去的。
   */
  const input = document.querySelector('[data-palette-input]') as HTMLInputElement;
  fireEvent.change(input, { target: { value: '校准' } });
  await waitFor(() =>
    expect(document.querySelector('[data-palette-row="file:a1"]')).not.toBeNull(),
  );
});

it('回车一个不属于当前任务的文件，预览拿到的是那一行本身', async () => {
  const bridge = fakeBridge();
  render(
    <App bridge={bridge} initial={{ ...initialState(), workspaceId: 'w', sessions: SESSIONS }} />,
  );
  fireEvent.keyDown(window, { code: 'KeyK', ctrlKey: true });
  const input = document.querySelector('[data-palette-input]') as HTMLInputElement;
  fireEvent.change(input, { target: { value: '校准' } });
  await waitFor(() =>
    expect(document.querySelector('[data-palette-row="file:a1"]')).not.toBeNull(),
  );

  fireEvent.click(document.querySelector('[data-palette-row="file:a1"]') as Element);

  /*
   * **`data-preview-mode` 是"拿到整行"与"落到兜底桩"的分水岭**——但分水岭在**名字**上，
   * 不在媒体类型上：预览层的 `mediaType` 取自取回的 payload（`AppLibrary.tsx:493`），
   * 行上那一格根本到不了这里。夹具答的是 `application/octet-stream`，于是模式由文件名
   * 决定：拿到真行（`…说明.md`）出 markdown，落到只有 id 的兜底桩（`a1`，没有扩展名）
   * 出 degraded。这一格同时守住了路由那一门——不切到转录，预览整个不渲染。
   */
  await waitFor(() =>
    expect(
      document.querySelector('[data-preview-overlay][data-preview-mode="markdown"]'),
    ).not.toBeNull(),
  );
});

it('动作表里那条「打开预览」按下去出的是预览，不是在文件管理器里定位', async () => {
  const bridge = fakeBridge();
  render(
    <App bridge={bridge} initial={{ ...initialState(), workspaceId: 'w', sessions: SESSIONS }} />,
  );
  fireEvent.keyDown(window, { code: 'KeyK', ctrlKey: true });
  const input = document.querySelector('[data-palette-input]') as HTMLInputElement;
  fireEvent.change(input, { target: { value: '校准' } });
  await waitFor(() =>
    expect(document.querySelector('[data-palette-row="file:a1"]')).not.toBeNull(),
  );

  // 先把选中挪到那一行：`→` 摊开的是**选中行**的动作表，缺省选中的是第一条结果。
  fireEvent.mouseMove(document.querySelector('[data-palette-row="file:a1"]') as Element);
  fireEvent.keyDown(input, { key: 'ArrowRight' });
  fireEvent.click(document.querySelector('[data-palette-row="file:a1/open"]') as Element);

  /*
   * **动作表那两条落到的地方必须真的不同。** 它们同在一张表上、名字不同，而"按下去
   * 发生了什么"此前只由断言 `action.type` 的纯函数用例守着——把「打开预览」偷偷改成
   * 派发 `reveal-file`，全仓一条都不红。`rowActions` 的文档注释记着同一个坑在任务那一档
   * 出过一次；这一格守的是文件那一档别再出第二次。
   */
  await waitFor(() => expect(document.querySelector('[data-preview-overlay]')).not.toBeNull());
  expect(bridge.call).not.toHaveBeenCalledWith(
    'plugin.call',
    expect.objectContaining({ method: 'files.reveal' }),
  );
});

it('别处工作区的文件，取内容时也把出处一起交出去', async () => {
  const bridge = fakeBridge();
  render(
    <App bridge={bridge} initial={{ ...initialState(), workspaceId: 'w', sessions: SESSIONS }} />,
  );
  fireEvent.keyDown(window, { code: 'KeyK', ctrlKey: true });
  const input = document.querySelector('[data-palette-input]') as HTMLInputElement;
  fireEvent.change(input, { target: { value: '校准' } });
  await waitFor(() =>
    expect(document.querySelector('[data-palette-row="file:a1"]')).not.toBeNull(),
  );

  fireEvent.click(document.querySelector('[data-palette-row="extra:expand-scope"]') as Element);
  await waitFor(() =>
    expect(document.querySelector('[data-palette-row="file:a9"]')).not.toBeNull(),
  );
  fireEvent.click(document.querySelector('[data-palette-row="file:a9"]') as Element);

  /*
   * **定位与取内容是两条各自独立的问路**，定位那一格守不到这一格：出处在
   * 取件 → 解出 owner → 打开预览三跳里任意一跳掉了，这里
   * 就收不到 `w-2`。夹具里那件文件在别处、当前工作区是 `w`——两个不同，才有区分力。
   */
  await waitFor(() =>
    expect(bridge.call).toHaveBeenCalledWith('plugin.call', {
      pluginId: FILE_SOURCE_ROW.id,
      method: 'files.read',
      params: { id: 'a9', workspaceId: 'w-2' },
    }),
  );
});

it('这个工作区的文件读不到时，面板说出来——不装成「没有文件」', async () => {
  const bridge = fakeBridge({ searchFails: true });
  render(
    <App bridge={bridge} initial={{ ...initialState(), workspaceId: 'w', sessions: SESSIONS }} />,
  );
  fireEvent.keyDown(window, { code: 'KeyK', ctrlKey: true });

  // 守的是整条接线：宿主拒绝 → 状态翻起来 → 面板画出那条提示。
  await waitFor(() =>
    expect(document.querySelector('[data-palette-notice="error"]')).not.toBeNull(),
  );
});

it('别处工作区的文件，定位时把出处一起交出去', async () => {
  const bridge = fakeBridge();
  render(
    <App bridge={bridge} initial={{ ...initialState(), workspaceId: 'w', sessions: SESSIONS }} />,
  );
  fireEvent.keyDown(window, { code: 'KeyK', ctrlKey: true });
  const input = document.querySelector('[data-palette-input]') as HTMLInputElement;
  fireEvent.change(input, { target: { value: '校准' } });
  await waitFor(() =>
    expect(document.querySelector('[data-palette-row="file:a1"]')).not.toBeNull(),
  );

  // 扩大到全部工作区，别处那一件才进来。
  fireEvent.click(document.querySelector('[data-palette-row="extra:expand-scope"]') as Element);
  await waitFor(() =>
    expect(document.querySelector('[data-palette-row="file:a9"]')).not.toBeNull(),
  );

  fireEvent.mouseMove(document.querySelector('[data-palette-row="file:a9"]') as Element);
  fireEvent.keyDown(input, { key: 'ArrowRight' });
  fireEvent.click(document.querySelector('[data-palette-row="file:a9/reveal"]') as Element);

  /*
   * **不传出处的话宿主拿当前工作区去查这个 id，只会答"查不到"**——而那条调用不 catch，
   * 用户看不到任何东西。夹具里那件文件在 `w-2`，当前工作区是 `w`：这两个不同，
   * 才守得住"出处真的传下去了"。
   */
  await waitFor(() =>
    expect(bridge.call).toHaveBeenCalledWith('plugin.call', {
      pluginId: FILE_SOURCE_ROW.id,
      method: 'files.reveal',
      params: { id: 'a9', workspaceId: 'w-2' },
    }),
  );
});

it('标题栏的放大镜就是面板入口，侧栏里不再单独摆搜索框', () => {
  const bridge = fakeBridge();
  render(
    <App bridge={bridge} initial={{ ...initialState(), workspaceId: 'w', sessions: SESSIONS }} />,
  );

  expect(document.querySelector('[data-session-search]')).toBeNull();
  expect(
    document
      .querySelector('[data-shell-titlebar]')
      ?.contains(document.querySelector('[data-session-search-toggle]')),
  ).toBe(true);
  fireEvent.click(document.querySelector('[data-session-search-toggle]') as Element);
  expect(document.querySelector('[data-palette]')).not.toBeNull();
});

/**
 * **守的是"浮层开着时应用级快捷键让位"**，所以用的必须是一个**带修饰键**的绑定。
 *
 * 这条用例第一版用的是 `Escape`：它照样绿，但绿的原因与浮层无关——裸 `Esc` 落在输入
 * 控件里时被 `yieldsToTextField` 挡住了，把让位那一整段守卫删掉它也不会红（独立评审
 * 实测）。`⌘B` 没有那层豁免，收起侧边栏又是看得见的。
 */
it('面板打开时应用级快捷键让位——⌘B 不会把侧边栏收起来', () => {
  const bridge = fakeBridge();
  render(
    <App bridge={bridge} initial={{ ...initialState(), workspaceId: 'w', sessions: SESSIONS }} />,
  );
  const collapsed = () => document.querySelector('[data-sidebar]')?.getAttribute('data-collapsed');
  const before = collapsed();

  fireEvent.keyDown(window, { code: 'KeyK', ctrlKey: true });
  expect(document.querySelector('[data-palette]')).not.toBeNull();
  fireEvent.keyDown(window, { code: 'KeyB', ctrlKey: true });

  expect(collapsed()).toBe(before);
  expect(document.querySelector('[data-palette]')).not.toBeNull();
});

it('面板关掉之后，同一个 ⌘B 又管用了', () => {
  const bridge = fakeBridge();
  render(
    <App bridge={bridge} initial={{ ...initialState(), workspaceId: 'w', sessions: SESSIONS }} />,
  );
  const collapsed = () => document.querySelector('[data-sidebar]')?.getAttribute('data-collapsed');
  const before = collapsed();

  fireEvent.keyDown(window, { code: 'KeyK', ctrlKey: true });
  fireEvent.keyDown(document.querySelector('[data-palette-input]') as Element, { key: 'Escape' });
  fireEvent.animationEnd(document.querySelector('[data-palette]') as HTMLElement);
  expect(document.querySelector('[data-palette]')).toBeNull();

  fireEvent.keyDown(window, { code: 'KeyB', ctrlKey: true });
  expect(collapsed()).not.toBe(before);
});
