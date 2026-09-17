import { createRef } from 'react';
import { createPortal } from 'react-dom';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { DocumentOverlay } from '@topos/ui/shared/ui/DocumentOverlay.js';
import { useDismiss } from '@topos/ui/shared/lib/use-dismiss.js';

afterEach(() => {
  /*
   * **每条用例之间要卸干净。** 这一份测的东西挂在 `document.body` 上（浮层 portal 到
   * 那儿），不卸载的话上一条留下的宿主还在，下一条 `querySelector` 取到的是**上一条的
   * 那个**——层级那两条就是这么互相污染的（页面那一档读出了弹窗那一档的 1001）。
   * 这个包没开 `globals`，`@testing-library/react` 的自动清理因此不生效，要自己调。
   */
  cleanup();
  document.querySelectorAll('iframe').forEach((node) => node.remove());
  document.querySelectorAll('[data-document-overlay]').forEach((node) => node.remove());
});

/**
 * **锚点不在主文档里就什么都不挂。**
 *
 * 这里此前有两条用例守着另一条路：浮层可以经 `NativeOverlayContext` 挂进一个独立的
 * 浮层子文档（输入区被搬进原生 `NSVisualEffectView` 子视图的那一档），位置再按
 * `data-native-glass-x/y` 补偿。那一整套系统材质已经撤掉——提供 context 的
 * `NativeGlassSurface` 没了，写 `data-native-glass` 的地方也没了，那条路连一个提供方
 * 都不剩，两条用例守的是一件不再发生的事。
 *
 * 留下来的是**这条路撤掉之后剩下的那条契约**：跨文档的锚点不再有人接管，于是明确地
 * 什么都不挂——而不是悄悄挂到主文档上去（那样浮层会飘在一个与触发器毫无关系的位置）。
 */
it('锚点在另一个文档里时不挂浮层', async () => {
  const frame = document.createElement('iframe');
  document.body.append(frame);
  const foreign = frame.contentDocument as Document;
  const host = foreign.createElement('div');
  foreign.body.append(host);
  const anchor = createRef<HTMLDivElement>();

  render(
    createPortal(
      <div ref={anchor}>
        <DocumentOverlay anchor={anchor}>
          <button data-foreign-overlay />
        </DocumentOverlay>
      </div>,
      host,
    ),
  );
  await waitFor(() => {
    expect(anchor.current).not.toBeNull();
  });

  expect(document.querySelector('[data-document-overlay]')).toBeNull();
});

it('自定义菜单先关闭交互，动画结束才回收，再开保持可操作', () => {
  const anchor = createRef<HTMLDivElement>();
  const action = vi.fn();
  const content = (open: boolean) => (
    <div ref={anchor}>
      <DocumentOverlay anchor={anchor} open={open}>
        <button data-motion-action="true" onClick={action} />
      </DocumentOverlay>
    </div>
  );
  const view = render(content(true));
  const button = document.querySelector('[data-motion-action]')!;
  view.rerender(content(false));
  expect(button.isConnected).toBe(true);
  expect(button.closest('[inert]')).not.toBeNull();
  view.rerender(content(true));
  fireEvent.click(document.querySelector('[data-motion-action]')!);
  expect(action).toHaveBeenCalledTimes(1);
  view.rerender(content(false));
  fireEvent.animationEnd(document.querySelector('[data-motion-action]')!);
  expect(document.querySelector('[data-motion-action]')).toBeNull();
  view.unmount();
});

it('普通文档菜单脱离输入区，同时保留菜单点击与外部关闭，卸载移除浮层', () => {
  const dismiss = vi.fn(),
    callback = vi.fn();
  function Menu() {
    const root = useDismiss(true, dismiss);
    return (
      <div ref={root} data-overlay-origin="true">
        <DocumentOverlay anchor={root}>
          <button data-overlay-action="true" onClick={callback} />
        </DocumentOverlay>
      </div>
    );
  }
  const view = render(<Menu />);
  const origin = view.container.querySelector('[data-overlay-origin]')!;
  const action = document.querySelector('[data-overlay-action]')!;
  expect(origin.contains(action)).toBe(false);
  const host = action.closest('[data-document-overlay]');
  expect(host?.parentElement).toBe(document.body);
  fireEvent.pointerDown(action);
  fireEvent.click(action);
  expect(callback).toHaveBeenCalledTimes(1);
  expect(dismiss).not.toHaveBeenCalled();
  fireEvent.pointerDown(document.body);
  expect(dismiss).toHaveBeenCalledTimes(1);
  view.unmount();
  expect(host?.isConnected).toBe(false);
});

/**
 * **浮层要比它的锚点所在那一层高一档。**
 *
 * 这个浮层 portal 到 `document.body`，于是它在层叠里的对手**不是页面内容，而是别的
 * portal**：antd 的对话框、抽屉、以及 antd 自己的下拉。此前它写死 `var(--z-overlay)`
 * （20），那是「页面内」那一档的值——只要锚点被摆进一个 antd 弹窗，浮层就整个画在
 * 弹窗底下。
 *
 * 用户报的是「定时任务手动添加的弹窗里，点击模型，弹不出来」。真浏览器实测：面板
 * **确实挂上了**（280×156，坐标也对），只是 `z-index: 20` 压在 `.ant-modal-wrap` 的
 * 1000 底下；同一页 antd 自己的下拉在弹窗里是 1250。定时任务编辑页从整屏改成浮窗的
 * 那一刻，这一条才第一次暴露。
 *
 * 判据取**相对值**而不是某个常数：从锚点往上把整条链上的数值层级看一遍，取最大的那个
 * 再加一。这样对话框、抽屉、命令面板、以及将来任何一种容器都自动成立，不必在这里维护
 * 一张跟着 antd 版本漂移的常数表。
 *
 * **取最大值而不是第一个命中的**：第一版停在第一个有层级的祖先处，那依赖「锚点到弹窗
 * 之间恰好没人写过 `z-index`」这个随时会被无意推翻的不变量——下面「链上有更低的层级
 * 挡在前面」那一条造的正是它翻车的那一刻。
 */
it('锚点在弹窗那一层时，浮层抬到弹窗之上', async () => {
  const anchor = createRef<HTMLDivElement>();
  render(
    // 1000 是 antd 6 给 `.ant-modal-wrap` 的层级（真浏览器实测）。
    <div style={{ zIndex: 1000, position: 'fixed' }}>
      <div ref={anchor}>
        <DocumentOverlay anchor={anchor}>
          <button data-in-modal />
        </DocumentOverlay>
      </div>
    </div>,
  );

  await waitFor(() => {
    expect(document.querySelector('[data-document-overlay]')).not.toBeNull();
  });
  const host = document.querySelector('[data-document-overlay]') as HTMLElement;

  expect(Number(host.style.zIndex)).toBe(1001);
});

it('锚点在普通页面里时，层级与从前一样落在页面那一档', async () => {
  const anchor = createRef<HTMLDivElement>();
  render(
    <div ref={anchor}>
      <DocumentOverlay anchor={anchor}>
        <button data-in-page />
      </DocumentOverlay>
    </div>,
  );

  await waitFor(() => {
    expect(document.querySelector('[data-document-overlay]')).not.toBeNull();
  });
  const host = document.querySelector('[data-document-overlay]') as HTMLElement;

  /*
   * 一路上没有任何数值层级，于是落到页面那一档。jsdom 解析不出 `--z-overlay`，
   * 走的是兜底值——**兜底值必须与 `tokens.css` 里那个数一致**，两处漂开的后果是
   * 浏览器里一档、用例里另一档，而用例照样全绿。
   */
  expect(Number(host.style.zIndex)).toBe(20);
});

/**
 * **下限那一条是承重的，不是防御性写法。**
 *
 * 输入坞自己带 `z-index: var(--z-raised)`（10，`layout.module.css`），而 app 侧那**六个**
 * 菜单消费者**全部**住在坞里（`.form` 自己就带那个层级）。少了 `Math.max(…, floor)`，
 * 它们会算成 11——掉到 `.previewColumn`（20）
 * 与 `.responsiveSider`（21）底下，于是 760px 以下开着预览时那些菜单整个被盖住，
 * 与用户报的那次现象一模一样。
 *
 * 上一版只有「弹窗 → 1001」一条，它杀得死 `found + 1` 却**杀不死下限**（去掉 clamp
 * 照样绿）。这一条专治那半边。
 */
it('锚点在比页面那一档更低的层里时，浮层不跟着掉下去', async () => {
  const anchor = createRef<HTMLDivElement>();
  render(
    // 10 是输入坞那一档（`--z-raised`）。
    <div style={{ zIndex: 10, position: 'relative' }}>
      <div ref={anchor}>
        <DocumentOverlay anchor={anchor}>
          <button data-in-dock />
        </DocumentOverlay>
      </div>
    </div>,
  );

  await waitFor(() => {
    expect(document.querySelector('[data-document-overlay]')).not.toBeNull();
  });
  const host = document.querySelector('[data-document-overlay]') as HTMLElement;

  expect(Number(host.style.zIndex)).toBe(20);
});

/**
 * **取的是整条链上最大的那个，不是第一个命中的。**
 *
 * 第一版写的是「第一个」，而那条判据依赖一个随时会被无意推翻的不变量：锚点到弹窗之间
 * 恰好没人写过 `z-index`。这里造的正是它翻车的那一刻——弹窗（1000）里再套一层
 * `z-index: 1` 的包装。按「第一个」算出的是 2、被下限抬成 20，浮层重新掉回弹窗底下。
 */
it('链上有更低的层级挡在前面时，仍按最高的那一层算', async () => {
  const anchor = createRef<HTMLDivElement>();
  render(
    <div style={{ zIndex: 1000, position: 'fixed' }}>
      <div style={{ zIndex: 1, position: 'relative' }}>
        <div ref={anchor}>
          <DocumentOverlay anchor={anchor}>
            <button data-nested />
          </DocumentOverlay>
        </div>
      </div>
    </div>,
  );

  await waitFor(() => {
    expect(document.querySelector('[data-document-overlay]')).not.toBeNull();
  });
  const host = document.querySelector('[data-document-overlay]') as HTMLElement;

  expect(Number(host.style.zIndex)).toBe(1001);
});
