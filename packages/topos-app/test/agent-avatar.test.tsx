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
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AgentAvatar, AgentAvatarProvider } from '@/AgentAvatar.js';
import { resetAvatarCache } from '@/avatar-source.js';
import type { HostBridge } from '@/host-bridge.js';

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
  it('没接 provider 时画兜底图标，不画破图', () => {
    render(<AgentAvatar avatar={{ id: 'ui-designer', path: 'avatars/expert.png' }} icon="bot" />);

    expect(face()?.getAttribute('data-agent-avatar')).toBe('icon');
  });

  it('压根没有头像引用时同样画兜底图标', () => {
    const { bridge } = bridgeOf({ mediaType: 'image/png', bytes: PIXEL });
    render(
      <AgentAvatarProvider bridge={bridge}>
        <AgentAvatar icon="users-round" />
      </AgentAvatarProvider>,
    );

    expect(face()?.getAttribute('data-agent-avatar')).toBe('icon');
  });

  it('接上之后把那张图画出来', async () => {
    const { bridge, call } = bridgeOf({ mediaType: 'image/png', bytes: PIXEL });
    render(
      <AgentAvatarProvider bridge={bridge}>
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
      <AgentAvatarProvider bridge={bridge}>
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
      <AgentAvatarProvider bridge={bridge}>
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
   * **运行期那三处按 agent 名查表。** 转录行、成员行、活动面板行手里只有一个专家名，
   * 既没有包 id 也没有路径；表由 provider 给。查不到就是这一位没有脸。
   */
  it('按 agent 名查得到就画那位的脸，查不到画兜底图标', async () => {
    const { bridge } = bridgeOf({ mediaType: 'image/png', bytes: PIXEL });
    render(
      <AgentAvatarProvider
        bridge={bridge}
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
