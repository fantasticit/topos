/**
 * **取头像字节那一趟发的是什么参数**（`topos-agent-identity` D3）。
 *
 * `summon.avatar` 一条方法两种来源，分叉判据是**给没给 `id`**：给了走包根，
 * 没给而给了 `workspaceId` 走工作区目录。这一层是界面唯一挑参数的地方。
 *
 * 挑错不会报错——宿主对一个不存在的包 id 回 `SUMMON_NOT_FOUND`，而取头像失败
 * 在界面上一律退回兜底图标，与「这一位没设头像」完全同形。因此判据落在
 * **真正发出去的那个参数对象**上，不是落在"有没有调用过"。
 */
import { describe, expect, it } from 'vitest';

import { cardAvatarOf } from '@/features/skill-catalog/model/summon-catalog.js';
import { createAvatarSource } from '@/platform/host/avatar-source.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

interface Sent {
  readonly method: string;
  readonly params: Record<string, unknown> | undefined;
}

function recordingBridge(sent: Sent[]): HostBridge {
  return {
    call: (method, params) => {
      sent.push({ method, params });
      return Promise.resolve({ mediaType: 'image/png', bytes: 'Zm9v' });
    },
    attach: () => undefined,
    subscribe: () => () => undefined,
    close: () => undefined,
    closed: Promise.resolve(),
  };
}

/** 两种卡各自算出来的那个引用；合成的判据不在这里重写一遍。 */
function refOf(card: Parameters<typeof cardAvatarOf>[0]) {
  const ref = cardAvatarOf(card);
  if (ref === undefined) {
    throw new Error('用例前提不成立：这张卡算不出头像引用');
  }
  return ref;
}

const PACKAGED = {
  kind: 'expert',
  id: 'ui-designer',
  lead: 'ui-designer',
  members: [],
  skills: [],
  source: 'package',
  avatar: 'avatars/expert.png',
} as const;

const SELF_BUILT = { ...PACKAGED, id: 'ws-reviewer', avatar: 'agents/avatars/ws-reviewer.png' };

describe('头像字节：两种来源各发各的参数', () => {
  it('随仓那一路带包 id，不带工作区', async () => {
    const sent: Sent[] = [];
    const source = createAvatarSource(recordingBridge(sent));

    await source?.read(refOf(PACKAGED));

    expect(sent).toEqual([
      { method: 'summon.avatar', params: { id: 'ui-designer', path: 'avatars/expert.png' } },
    ]);
  });

  it('自建那一路带工作区标识，且一个 id 都不许带', async () => {
    const sent: Sent[] = [];
    const source = createAvatarSource(recordingBridge(sent));

    await source?.read(refOf({ ...SELF_BUILT, workspaceId: 'w1' }));

    /*
     * **`toEqual` 是有意的**：多带一个 `id` 会让宿主走回包那一路
     * （`optionalString(params, 'id')` 收得到任何非空串），当场找不到那个包。
     * 只断"含有 workspaceId"的话，一份两个都塞的实现照样能过。
     */
    expect(sent).toEqual([
      {
        method: 'summon.avatar',
        params: { workspaceId: 'w1', path: 'agents/avatars/ws-reviewer.png' },
      },
    ]);
  });

  it('没有桥就没有取图的路——不是一个点了没反应的加载器', () => {
    expect(createAvatarSource(undefined)).toBeUndefined();
  });
});
