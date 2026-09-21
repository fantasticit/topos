/**
 * **界面那一侧的 RPC 适配层：方法名与参数形状。**
 *
 * 这层看着薄，但它是接线的唯一真相，而真相里有几处对不上直觉——比如"删掉一支小队"
 * 走的是 `summon.remove`（带 `kind`），不是 `team.remove`。拼错一个字的后果是一次
 * 静默的失败：界面把请求发出去了，宿主那边没有这个方法。
 *
 * 另外两件事也只有这里说得清：宿主还没连上时报的是**一句人话**而不是解引用
 * `undefined`；宿主回了个形状不对的东西时**不把它当数据用**。
 */
import { describe, expect, it, vi } from 'vitest';

import { createCollaborationService } from '@/surface/service.js';

function serviceWith(reply: unknown = {}) {
  const call = vi.fn(async (_method: string, _params: Record<string, unknown>) => reply);
  return { service: createCollaborationService({ call } as never), call };
}

describe('协作服务的 RPC 接线', () => {
  it('每个动作发出去的方法名与参数形状', async () => {
    const { service, call } = serviceWith({ profiles: [], config: { name: 't' } });

    await service.listAgents('w1');
    await service.saveAgent('w1', { id: 'a1' } as never);
    await service.removeAgent('w1', 'a1');
    await service.saveTeam('w1', { name: 'delivery' } as never);
    await service.readTeam('w1', 'delivery');
    await service.removeTeam('w1', 'delivery');

    expect(call.mock.calls).toEqual([
      ['agent.list', { workspaceId: 'w1' }],
      ['agent.save', { workspaceId: 'w1', profile: { id: 'a1' } }],
      ['agent.remove', { workspaceId: 'w1', id: 'a1' }],
      ['team.save', { workspaceId: 'w1', config: { name: 'delivery' } }],
      ['team.read', { workspaceId: 'w1', name: 'delivery' }],
      // 删小队走的是通用的召唤物移除口，带 `kind`——不是 `team.remove`。
      ['summon.remove', { workspaceId: 'w1', kind: 'team', id: 'delivery' }],
    ]);
  });

  /*
   * **没填令牌变量名时不写这个键**，而不是写一个 `undefined`：宿主那边按
   * "有没有这个键"决定要不要去取凭据，一个显式的 `undefined` 会被当成"填了个空的"。
   */
  it('探测远程 Agent 时，令牌变量名填了才带上', async () => {
    const { service, call } = serviceWith({ name: 'Remote' });

    await service.probeRemote('w1', 'https://127.0.0.1/a2a');
    await service.probeRemote('w1', 'https://127.0.0.1/a2a', 'TOKEN_ENV');

    expect(call.mock.calls[0]?.[1]).toEqual({
      workspaceId: 'w1',
      agentCardUrl: 'https://127.0.0.1/a2a',
    });
    expect(call.mock.calls[1]?.[1]).toMatchObject({ bearerTokenEnv: 'TOKEN_ENV' });
  });

  /*
   * 宿主回的东西**不一定是这个形状**（旧版本、错误响应、逃生舱）。
   * 拿它当数组用会在界面里炸成一句 `map of undefined`，而那句话对用户毫无意义。
   */
  it('列 Agent 时，回来的东西形状不对就当作空', async () => {
    const { service } = serviceWith({ profiles: '不是数组' });

    await expect(service.listAgents('w1')).resolves.toEqual([]);
  });

  /*
   * **读不到配置要抛，不能返回一个空壳。** 空壳会被编辑表单当成"这支小队什么都没配"，
   * 保存下去就把原配置抹了——比报错坏得多。
   */
  it('读小队配置拿不到对象时当场报错', async () => {
    const { service } = serviceWith({ config: null });

    await expect(service.readTeam('w1', 'delivery')).rejects.toThrow('delivery');
  });

  /*
   * 宿主还没连上时，每一条路都该说同一句人话。**逐个都要过**：只测一条的话，
   * 漏掉的那几条会在解引用 `undefined` 时抛出一句用户看不懂的话。
   */
  it('宿主没连上时，每一条路都报同一句可读的话', async () => {
    const service = createCollaborationService(undefined);
    const actions = [
      () => service.listAgents('w1'),
      () => service.saveAgent('w1', { id: 'a1' } as never),
      () => service.removeAgent('w1', 'a1'),
      () => service.probeRemote('w1', 'https://127.0.0.1/a2a'),
      () => service.saveTeam('w1', { name: 'delivery' } as never),
      () => service.readTeam('w1', 'delivery'),
      () => service.removeTeam('w1', 'delivery'),
    ];

    for (const act of actions) {
      await expect(act()).rejects.toThrow('尚未连接到后台服务');
    }
  });
});

/**
 * **传完头像必须把那个工作区的取图缓存丢掉。**
 *
 * 取图那一层的缓存键是 `<id>/<path>`，而覆盖一张**同格式**的头像路径一个字都不变——
 * 键不变，`loadAvatar` 第一句就回旧的 data URL。现象是表单里换好了、目录卡上还是旧的：
 * **同一位 Agent 同一时刻两张脸**。
 *
 * 这一条由独立评审挖出来：`resetAvatarCache` 当时全仓**零生产调用者**，上传那条路
 * 没有任何失效钩子。判的是"缓存里那一条真的没了"，不是"某个函数被调过"。
 */
describe('传完头像之后的缓存失效', () => {
  it('同一条路径重传之后，取图不再回旧的那一份', async () => {
    const { loadAvatar, cachedAvatar } = await import('@topos/ui/shared/lib/avatar-source.js');
    const ref = { id: 'workspace:w1', path: 'agents/avatars/a.png' };
    /* 走真实那条取图路把缓存填起来，不为用例另开一个塞缓存的口。 */
    await loadAvatar({ read: async () => ({ mediaType: 'image/png', bytes: 'T0xE' }) }, ref);
    expect(cachedAvatar(ref)).not.toBeUndefined();

    const { service } = serviceWith({ avatar: 'avatars/a.png' });
    await service.uploadAgentAvatar('w1', 'a', { mediaType: 'image/png', bytes: 'AQ==' });

    expect(cachedAvatar(ref)).toBeUndefined();
  });

  /* 别的工作区不该被连坐——清全表会让整屏重新取一遍图。 */
  it('别的工作区那几张不受影响', async () => {
    const { loadAvatar, cachedAvatar } = await import('@topos/ui/shared/lib/avatar-source.js');
    const other = { id: 'workspace:w2', path: 'agents/avatars/b.png' };
    const kept = await loadAvatar(
      { read: async () => ({ mediaType: 'image/png', bytes: 'S0VFUA==' }) },
      other,
    );

    const { service } = serviceWith({ avatar: 'avatars/a.png' });
    await service.uploadAgentAvatar('w1', 'a', { mediaType: 'image/png', bytes: 'AQ==' });

    expect(cachedAvatar(other)).toBe(kept);
  });
});
