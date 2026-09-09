import { createAvatarSource } from '@/platform/host/avatar-source.js';
/**
 * **一位 agent 的脸：有头像就画头像，没有就画兜底图标。**
 *
 * 三条判据，各守一个不会报错的形态：
 *
 *  1. **没接上（用例、还没连宿主的那一刻）画兜底图标**——这与"这个包没声明头像"
 *     走同一条降级，屏幕上不该多出一个加载失败的破图。
 *  2. **接上了就把那张图画出来**，且 `data:` URL 由 `mediaType` + `bytes` 两栏拼成：
 *     缺任一栏拼出来的是 `data:undefined;base64,…`，浏览器当 `text/plain` 画成一片
 *     空白——与"这张图坏了"在屏幕上完全同形。
 *  3. **同一张图只取一次**。它会同时出现在目录卡、详情弹窗、转录行、活动面板行上，
 *     而一张 300 KB。每处各取一遍不会报错，只是慢十倍。
 *
 * 判据落在 `data-agent-avatar` 这枚**符号键**上（`image` / `icon` 两档），不落在
 * 样式或文案上——那正是 `topos/no-presentation-assertion` 要拦的东西。
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { HostBridge } from '@/platform/host/host-bridge.js';
import { resetAvatarCache } from '@/shared/lib/avatar-source.js';
import { AgentAvatar, AgentAvatarProvider } from '@/shared/ui/AgentAvatar.js';
import { AgentProductIcon } from '@topos/ui/shared/ui/AgentProductIcon.js';

beforeEach(() => {
  resetAvatarCache();
});

afterEach(() => {
  cleanup();
});

/** 一张最小的 png（1×1）。内容无所谓——判据是"拼出来的 URL 里带着它"。 */
const PIXEL = 'iVBORw0KGgo=';

function bridgeOf(reply: unknown): { bridge: HostBridge; call: ReturnType<typeof vi.fn> } {
  const call = vi.fn(async () => reply);
  return { bridge: { call } as unknown as HostBridge, call };
}

const face = (): HTMLElement | null => document.querySelector('[data-agent-avatar]');

describe('AgentAvatar', () => {
  it('产品兜底使用指定的 Claude Code 与 Codex 图形', () => {
    render(
      <>
        <AgentProductIcon provider="claude-code" />
        <AgentProductIcon provider="codex" />
      </>,
    );

    expect(
      document.querySelector('[data-agent-product-icon="claude-code"] path')?.getAttribute('d'),
    ).toContain('M20.998 10.949H24');
    expect(
      document.querySelector('[data-agent-product-icon="codex"] path')?.getAttribute('d'),
    ).toContain('M19.503 0H4.496');
  });

  it('没接 provider 时画兜底图标，不画破图', () => {
    render(<AgentAvatar avatar={{ id: 'ui-designer', path: 'avatars/expert.png' }} icon="bot" />);

    expect(face()?.getAttribute('data-agent-avatar')).toBe('icon');
  });

  it('压根没有头像引用时同样画兜底图标', () => {
    const { bridge } = bridgeOf({ mediaType: 'image/png', bytes: PIXEL });
    render(
      <AgentAvatarProvider source={createAvatarSource(bridge)}>
        <AgentAvatar icon="users-round" />
      </AgentAvatarProvider>,
    );

    expect(face()?.getAttribute('data-agent-avatar')).toBe('icon');
  });

  it('接上之后把那张图画出来', async () => {
    const { bridge, call } = bridgeOf({ mediaType: 'image/png', bytes: PIXEL });
    render(
      <AgentAvatarProvider source={createAvatarSource(bridge)}>
        <AgentAvatar avatar={{ id: 'ui-designer', path: 'avatars/expert.png' }} icon="bot" />
      </AgentAvatarProvider>,
    );

    await waitFor(() => {
      expect(face()?.getAttribute('data-agent-avatar')).toBe('image');
    });
    expect(face()?.getAttribute('src')).toBe(`data:image/png;base64,${PIXEL}`);
    expect(call).toHaveBeenCalledWith('summon.avatar', {
      id: 'ui-designer',
      path: 'avatars/expert.png',
    });
  });

  /**
   * **取不到就是没有。** 回一份缺了 `mediaType` 的回话时不许拼出 `data:undefined;…`
   * ——那在屏幕上是一片空白，而空白与"图坏了"分不开。
   */
  it('回话缺一栏时退回兜底图标，不拼一个坏 URL', async () => {
    const { bridge } = bridgeOf({ bytes: PIXEL });
    render(
      <AgentAvatarProvider source={createAvatarSource(bridge)}>
        <AgentAvatar avatar={{ id: 'ui-designer', path: 'avatars/expert.png' }} icon="bot" />
      </AgentAvatarProvider>,
    );

    await waitFor(() => {
      expect(face()?.getAttribute('data-agent-avatar')).toBe('icon');
    });
  });

  it('同一张图出现好几处，也只取一次', async () => {
    const { bridge, call } = bridgeOf({ mediaType: 'image/png', bytes: PIXEL });
    const ref = { id: 'ui-designer', path: 'avatars/expert.png' };
    render(
      <AgentAvatarProvider source={createAvatarSource(bridge)}>
        <AgentAvatar avatar={ref} icon="bot" />
        <AgentAvatar avatar={ref} icon="bot" />
        <AgentAvatar avatar={ref} icon="bot" />
      </AgentAvatarProvider>,
    );

    await waitFor(() => {
      expect(document.querySelectorAll('[data-agent-avatar="image"]')).toHaveLength(3);
    });
    expect(call).toHaveBeenCalledTimes(1);
  });

  /**
   * **头像要占满外面那个身份章，不是在它中间画一个小方块。**
   *
   * 六个渲染点里有五个把这枚脸放进一个已经定好尺寸的容器（目录卡 40px、详情 48px、
   * 名单与 `/` 清单 24–28px、活动挂件 24px），那些容器自带淡色底与圆角——本来是给
   * 一枚**图标**准备的衬底。一张头像照 `size` 画进去，屏幕上就是一张 18px 的小图浮在
   * 一块 40px 的淡紫方块中间（实测截图就是这个样子）。
   *
   * 判据落在「有没有那个行内的固定尺寸」上：`fill` 开着时不许再写死像素，
   * 否则 CSS 里那句 `width: 100%` 会被行内样式盖掉——而那正是这条 bug 的形态。
   */
  it('fill 开着时不写死像素，交给容器定尺寸', async () => {
    const { bridge } = bridgeOf({ mediaType: 'image/png', bytes: PIXEL });
    render(
      <AgentAvatarProvider source={createAvatarSource(bridge)}>
        <AgentAvatar
          avatar={{ id: 'ui-designer', path: 'avatars/expert.png' }}
          icon="bot"
          size={18}
          fill
        />
      </AgentAvatarProvider>,
    );

    await waitFor(() => {
      expect(face()?.getAttribute('data-agent-avatar')).toBe('image');
    });
    expect(face()?.style.width).toBe('');
    expect(face()?.style.height).toBe('');
  });

  /**
   * **撤掉行内尺寸之后，得真有一条规则把它撑满。**
   *
   * 这一条是被自己踩出来的：上面那条断言只看「有没有行内尺寸」，于是一次**只删了
   * 行内尺寸、样式表里那条 `.imageFill` 压根没落地**的改动照样全绿——而屏幕上那张图
   * 会塌回它的固有尺寸。CSS Module 在用例里不解析，`styles.imageFill` 是
   * `undefined`，`cx` 顺手把它丢掉，DOM 上一点痕迹都没有。
   *
   * 所以判据落在**样式文件本身**（`dock-height.test.ts` 有同样的先例）：那条规则要在，
   * 而且要把两个方向都撑满、圆角随容器。断的是「撑满」这条性质，不是某个色值或间距
   * ——后者才是 `topos/no-presentation-assertion` 要拦的东西。
   */
  it('样式表里真有那条把图撑满的规则', () => {
    const css = readFileSync(
      createRequire(import.meta.url).resolve('@topos/ui/shared/ui/agent-avatar.module.css'),
      'utf8',
    ).replace(/\/\*[\s\S]*?\*\//g, '');
    const at = css.indexOf('.imageFill');
    expect(at).toBeGreaterThan(-1);
    const body = css.slice(css.indexOf('{', at) + 1, css.indexOf('}', at));

    expect(body).toMatch(/width:\s*100%/);
    expect(body).toMatch(/height:\s*100%/);
    // 形状随容器：否则就是一枚圆头像嵌在一块圆角方块里，两层形状。
    expect(body).toMatch(/border-radius:\s*inherit/);
  });

  /**
   * **不开 fill 的那两处仍按 size 见方画**（`SummonChip` 与转录卡，图片直接落在按钮
   * 或行里，外面没有定好尺寸的盒）。少了这一条，一个"把 fill 变成恒真"的实现照样绿，
   * 而那两处的图会塌成 0×0。
   */
  it('不开 fill 时仍按 size 见方画', async () => {
    const { bridge } = bridgeOf({ mediaType: 'image/png', bytes: PIXEL });
    render(
      <AgentAvatarProvider source={createAvatarSource(bridge)}>
        <AgentAvatar
          avatar={{ id: 'ui-designer', path: 'avatars/expert.png' }}
          icon="bot"
          size={13}
        />
      </AgentAvatarProvider>,
    );

    await waitFor(() => {
      expect(face()?.getAttribute('data-agent-avatar')).toBe('image');
    });
    expect(face()?.style.width).toBe('13px');
  });

  /**
   * **运行期那三处按 agent 名查表。** 转录行、成员行、活动面板行手里只有一个专家名，
   * 既没有包 id 也没有路径；表由 provider 给。查不到就是这一位没有脸。
   */
  it('按 agent 名查得到就画那位的脸，查不到画兜底图标', async () => {
    const { bridge } = bridgeOf({ mediaType: 'image/png', bytes: PIXEL });
    render(
      <AgentAvatarProvider
        source={createAvatarSource(bridge)}
        avatars={new Map([['researcher', { id: 'gpt-researcher-team', path: 'avatars/r.png' }]])}
      >
        <span data-known>
          <AgentAvatar agent="researcher" icon="bot" />
        </span>
        <span data-unknown>
          <AgentAvatar agent="nobody" icon="bot" />
        </span>
      </AgentAvatarProvider>,
    );

    await waitFor(() => {
      expect(
        document
          .querySelector('[data-known] [data-agent-avatar]')
          ?.getAttribute('data-agent-avatar'),
      ).toBe('image');
    });
    expect(
      document
        .querySelector('[data-unknown] [data-agent-avatar]')
        ?.getAttribute('data-agent-avatar'),
    ).toBe('icon');
  });
});
