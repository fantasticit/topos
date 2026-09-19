/**
 * **命令式浮层必须长在 `ConfigProvider` 那棵树上。**
 *
 * `antd-static-theme.browser.test.ts` 在真引擎里量过：静态 `Modal.confirm` 弹出来的
 * 确认框拿不到当前主题——暗色档下标题与正文是黑字，主按钮是 antd 缺省的蓝。治法是把
 * `App` 的 context holder 挂在组合根上（`AppProviders`），让 `confirmOverlay` 与
 * `appMessage()` 取上下文里那一份实例。
 *
 * 这一份守的是**接线本身**：挂没挂上，在 jsdom 里就判得出来，不必起浏览器。
 *
 * ## 判据为什么是"随根一起收走"
 *
 * 先试过拿 cssinjs 那枚 `css-dev-only-do-not-override-<hash>` 类名当证据——**不成立**：
 * antd 6 默认走 CSS 变量，token 落在变量里，哈希只编码组件样式本身，两份主题算出来
 * 的哈希一模一样（实测两边都是同一串）。那条判据一个变异都杀不掉。
 *
 * 真正有区分力的是**归属**：上下文里那一份 holder 长在 React 树上，根一卸载它连同
 * 弹出的浮层一起没；静态方法自己 `createRoot` 另起一棵，根卸载了它还挂在 `document`
 * 上。这既是主题接不上的同一个根因，也是一条用户看得见的后果——切换工作区、重挂根
 * 的时候，命令式弹出的确认框本该跟着走。
 */
import { act, cleanup, render, renderHook, waitFor } from '@testing-library/react';
import { message as staticMessage, Modal } from 'antd';
import { useEffect } from 'react';
import { afterEach, expect, it } from 'vitest';

import { AppProviders } from '@/app/composition/AppProviders.js';
import { initialState } from '@/app/composition/app-state.js';
import { useWorkspaceAppearance } from '@/app/composition/use-workspace-appearance.js';
import { confirmOverlay } from '@/shared/ui/AppOverlay.js';
import { appMessage, appModal } from '@/shared/ui/app-statics.js';

afterEach(() => {
  cleanup();
  // 变异跑红时静态那棵树会留在 document 上，清掉免得污染后一条。
  Modal.destroyAll();
  staticMessage.destroy();
});

const EMPTY_AVATARS = new Map<string, never>();

function initialSurface() {
  const { result } = renderHook(() => useWorkspaceAppearance(initialState()));
  return result.current.surface;
}

function renderRoot() {
  return render(
    <AppProviders
      scheme="dark"
      typeSize={14}
      wallpaper={false}
      surface={initialSurface()}
      bridge={undefined}
      workspaceService={undefined}
      avatars={EMPTY_AVATARS}
    >
      <div data-probe="in-tree" />
    </AppProviders>,
  );
}

it('命令式确认框长在根上，根卸载它就跟着收走', async () => {
  const view = renderRoot();
  act(() => {
    confirmOverlay({ title: '删除这条规则' });
  });
  await waitFor(() => {
    expect(document.querySelector('.ant-modal-confirm')).not.toBeNull();
  });
  act(() => {
    view.unmount();
  });
  expect(document.querySelector('.ant-modal-confirm')).toBeNull();
});

it('命令式提示条长在根上，根卸载它就跟着收走', async () => {
  const view = renderRoot();
  act(() => {
    void appMessage().info('还没有可查看的产物文件。');
  });
  await waitFor(() => {
    expect(document.querySelector('.ant-message-notice')).not.toBeNull();
  });
  act(() => {
    view.unmount();
  });
  expect(document.querySelector('.ant-message-notice')).toBeNull();
});

it('子树第一轮 effect 里出声，取到的已经是上下文那一份', async () => {
  // 绑定写在 `StaticsBinding` 的渲染期而不是它的 effect 里，守的就是这一刻：React 的
  // effect 自底向上跑，子树的第一轮先于父层——冷启动时那一轮里出的声不该退回静态方法。
  let firstEffect: unknown;
  function Probe() {
    useEffect(() => {
      firstEffect = appMessage();
    }, []);
    return null;
  }
  render(
    <AppProviders
      scheme="dark"
      typeSize={14}
      wallpaper={false}
      surface={initialSurface()}
      bridge={undefined}
      workspaceService={undefined}
      avatars={EMPTY_AVATARS}
    >
      <Probe />
    </AppProviders>,
  );
  await waitFor(() => {
    expect(firstEffect).not.toBeUndefined();
  });
  expect(firstEffect).not.toBe(staticMessage);
});

it('根挂上之后取到的不再是 antd 的静态方法', () => {
  expect(appModal()).toBe(Modal);
  expect(appMessage()).toBe(staticMessage);
  const view = renderRoot();
  expect(appModal()).not.toBe(Modal);
  expect(appMessage()).not.toBe(staticMessage);
  act(() => {
    view.unmount();
  });
  // 根收走之后退回静态方法：出声这件事本身不会断，只是主题跟不上。
  expect(appModal()).toBe(Modal);
  expect(appMessage()).toBe(staticMessage);
});
