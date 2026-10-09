/**
 * 「我的文件」页进页即问 owner 一次，且只认「有没有这条能力」（自 App 迁入，硬切 C3c）。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { LibraryPane } from '@/surface/library/ui/AppLibrary.js';

afterEach(cleanup);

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
