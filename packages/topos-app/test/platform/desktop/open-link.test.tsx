import { ExternalLinkProvider } from '@/shared/ui/ExternalLinkProvider.js';
/**
 * **桌面壳里的链接要点得开。**
 *
 * 实测形态：转录里模型给出的链接，点一下毫无反应——`MarkdownLink` 渲染的是
 * `<a target="_blank">`，那在浏览器里是对的，在 webview 里新窗口请求被拦下，
 * 而壳此前**没有任何一条路**把它转给系统浏览器（`capabilities/default.json` 里
 * 一条 opener / shell 权限都没有）。用户点了没反应，也没有一处报错。
 *
 * ## 两条路都要留
 *
 *  - 桌面壳：拦下这一下，交给壳的 `open_external` 命令；
 *  - 浏览器（开发时直接开页面、将来的 web 版）：**什么都不做**，`target="_blank"`
 *    原样生效。判据因此必须是**同步**的——`preventDefault` 过不了 `await`，
 *    无条件阻止会让浏览器里的链接彻底打不开（这是第一版真踩到的坑）。
 *
 * ## 协议白名单不在这一层
 *
 * 「什么协议才允许被打开」由壳的 `open_external` 说了算（`lib.rs` 的
 * `OPENABLE_SCHEMES`）。这一页上跑着的不只有我们自己的界面——内核级插件贡献的
 * `ui/index.js` 与本应用同 realm、同权限，把校验放在 JS 侧等于让被防的一方自己
 * 看门。这份用例因此不测协议，只测「这一下有没有被交出去」。
 */
import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  OPEN_EXTERNAL_COMMAND,
  desktopOpenerOf,
  openDesktopLink,
  openExternalLink,
} from '@/platform/desktop/open-link.js';
import { MarkdownLink } from '@/shared/ui/MentionText.js';

afterEach(() => {
  cleanup();
  delete (window as { __TAURI__?: unknown }).__TAURI__;
  delete (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
});

/** 装一个假的壳。两处入口都要认——真实环境里 Tauri 按版本给其中一个。 */
function plantShell(invoke: (command: string, args?: unknown) => Promise<unknown>): void {
  (window as { __TAURI__?: unknown }).__TAURI__ = { core: { invoke } };
}

describe('这一下交不交给壳，是同步判得出来的', () => {
  it('装着壳就拿得到那个入口', () => {
    plantShell(async () => undefined);

    expect(desktopOpenerOf(window)).toBeTypeOf('function');
  });

  it('浏览器里拿不到——调用方据此不阻止默认行为', () => {
    expect(desktopOpenerOf(window)).toBeUndefined();
  });

  it('老一点的壳走 __TAURI_INTERNALS__ 那个入口，一样认', () => {
    (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {
      invoke: async () => undefined,
    };

    expect(desktopOpenerOf(window)).toBeTypeOf('function');
  });
});

describe('交给壳的那一下', () => {
  it('本机网页交给应用内预览，不再调用系统打开器', async () => {
    const invoke = vi.fn(async () => undefined);
    const preview = vi.fn();
    plantShell(invoke);

    expect(await openDesktopLink(window, 'http://127.0.0.1:5173/report', preview)).toBe(true);
    expect(preview).toHaveBeenCalledWith('http://127.0.0.1:5173/report');
    expect(invoke).not.toHaveBeenCalled();
  });

  it('还没有当前会话时不吞本机链接，退回系统打开器', async () => {
    const invoke = vi.fn(async () => undefined);
    plantShell(invoke);

    expect(await openDesktopLink(window, 'http://localhost:5173/report')).toBe(true);
    expect(invoke).toHaveBeenCalledWith(OPEN_EXTERNAL_COMMAND, {
      url: 'http://localhost:5173/report',
    });
  });

  it('浏览器环境不接管本机链接，也不调用预览回调', async () => {
    const preview = vi.fn();

    expect(await openDesktopLink(window, 'http://127.0.0.1:5173/report', preview)).toBe(false);
    expect(preview).not.toHaveBeenCalled();
  });

  it('走的是 open_external，带上原样的地址', async () => {
    const invoke = vi.fn(async () => undefined);
    plantShell(invoke);

    expect(await openExternalLink(window, 'https://example.invalid/a?b=1')).toBe(true);
    expect(invoke).toHaveBeenCalledWith(OPEN_EXTERNAL_COMMAND, {
      url: 'https://example.invalid/a?b=1',
    });
  });

  it('浏览器里回 false，且一个命令都不发', async () => {
    expect(await openExternalLink(window, 'https://example.invalid/')).toBe(false);
  });

  /**
   * **壳拒绝也算接管。**
   *
   * 回 `false` 会让 webview 再按 `target="_blank"` 试一次，而那条路正是这一层要
   * 取代的（它什么都不会发生）——于是用户看到的仍旧是「点了没反应」，只是这次
   * 连原因都被我们自己盖住了。
   */
  it('壳拒了也回 true——不许退回那条什么都不会发生的老路', async () => {
    plantShell(async () => {
      throw new Error('协议不在白名单里');
    });

    expect(await openExternalLink(window, 'file:///etc/passwd')).toBe(true);
  });

  /**
   * **被挡下来的那一下要留下线索。**
   *
   * 这里此前是个光秃秃的 `catch {}`，而注释写着"留一条控制台噪音"——那条噪音根本
   * 不存在（被 `await` 捕获的 rejection 不会自己打印）。于是壳那句三段式拒绝进不了
   * 任何地方，用户点非白名单链接**毫无反应、零线索**，与这一整块要根除的症状逐字
   * 相同，只是这次是我们自己盖住的。
   *
   * 判据落在**有没有留下线索、原话在不在**，不落在措辞：那句话是壳写的，改它不该
   * 让这条红；而它整个消失必须让这条红。
   */
  it('挡下来的那一下留得下线索，且带着壳那句原话', async () => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    plantShell(async () => {
      throw new Error('链接「file:///etc/passwd」未被打开：仅支持…');
    });

    await openExternalLink(window, 'file:///etc/passwd');

    expect(warned).toHaveBeenCalled();
    expect(warned.mock.calls.flat().join(' ')).toContain('未被打开');
    warned.mockRestore();
  });
});

describe('链接本身：点击行为与语义', () => {
  it('桌面壳里点一下会把地址交出去，且不走原生跳转', async () => {
    const invoke = vi.fn(async () => undefined);
    plantShell(invoke);
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    render(
      <ExternalLinkProvider
        open={
          desktopOpenerOf(window) === undefined
            ? undefined
            : (href) => {
                void openExternalLink(window, href);
              }
        }
      >
        <MarkdownLink href="https://example.invalid/doc">文档</MarkdownLink>
      </ExternalLinkProvider>,
    );

    const link = document.querySelector('[data-md-link]') as HTMLAnchorElement;
    const clicked = new MouseEvent('click', { bubbles: true, cancelable: true });
    link.dispatchEvent(clicked);
    await user.unhover(link);

    expect(invoke).toHaveBeenCalledWith(OPEN_EXTERNAL_COMMAND, {
      url: 'https://example.invalid/doc',
    });
    expect(clicked.defaultPrevented).toBe(true);
  });

  it('浏览器里不拦——原生的 target=_blank 得留住', () => {
    render(
      <ExternalLinkProvider
        open={
          desktopOpenerOf(window) === undefined
            ? undefined
            : (href) => {
                void openExternalLink(window, href);
              }
        }
      >
        <MarkdownLink href="https://example.invalid/doc">文档</MarkdownLink>
      </ExternalLinkProvider>,
    );

    const link = document.querySelector('[data-md-link]') as HTMLAnchorElement;
    const clicked = new MouseEvent('click', { bubbles: true, cancelable: true });
    link.dispatchEvent(clicked);

    expect(clicked.defaultPrevented).toBe(false);
  });

  /**
   * **修饰键交回给平台。** 按住 ⌘/Ctrl 点的时候用户要的是他自己那套行为
   * （后台新开、下载），把它也拦下来是替他做主。
   */
  it('按着修饰键点不拦', () => {
    plantShell(async () => undefined);
    render(
      <ExternalLinkProvider
        open={
          desktopOpenerOf(window) === undefined
            ? undefined
            : (href) => {
                void openExternalLink(window, href);
              }
        }
      >
        <MarkdownLink href="https://example.invalid/doc">文档</MarkdownLink>
      </ExternalLinkProvider>,
    );

    const link = document.querySelector('[data-md-link]') as HTMLAnchorElement;
    const clicked = new MouseEvent('click', { bubbles: true, cancelable: true, metaKey: true });
    link.dispatchEvent(clicked);

    expect(clicked.defaultPrevented).toBe(false);
  });

  /**
   * **`href` / `target` / `rel` 一个都不能丢。** 右键「复制链接地址」、中键新开、
   * 读屏对链接的识别都靠它们，而那些在桌面壳里同样是用户会用的动作。
   */
  it('接管点击不等于把链接变成一个按钮', () => {
    plantShell(async () => undefined);
    render(
      <ExternalLinkProvider
        open={
          desktopOpenerOf(window) === undefined
            ? undefined
            : (href) => {
                void openExternalLink(window, href);
              }
        }
      >
        <MarkdownLink href="https://example.invalid/doc">文档</MarkdownLink>
      </ExternalLinkProvider>,
    );

    const link = document.querySelector('[data-md-link]') as HTMLAnchorElement;
    expect(link.tagName).toBe('A');
    expect(link.getAttribute('href')).toBe('https://example.invalid/doc');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
  });
});
