/**
 * **自建 Agent 的头像引用**（`topos-agent-identity` D3）。
 *
 * 目录里现在有两种来源的卡：随仓的包（头像相对包根）与工作区里自建的 Agent
 * （头像相对工作区目录）。取字节那条方法只有一条（`summon.avatar`），它按
 * **给没给 `id`** 分叉——因此界面必须在合成引用那一刻就把来源带上，
 * 而**带法只有一处**（`cardAvatarOf`）。
 *
 * 漏带的后果不报错：自建那一批的头像全部取不到，屏幕上与「这一位没设头像」
 * 一模一样，而后者是常态。
 */
import { describe, expect, it } from 'vitest';

import {
  asSummonCatalog,
  avatarWorkspaceOf,
  avatarsByAgentOf,
  cardAvatarOf,
} from '@/features/skill-catalog/model/summon-catalog.js';
import { avatarKeyOf } from '@/shared/lib/avatar-source.js';

/** 宿主 `summon.list` 回话的形状：自建那一条带 `workspaceId`，随仓那一条不带。 */
const REPLY = {
  experts: [
    {
      kind: 'expert',
      id: 'ui-designer',
      lead: 'ui-designer',
      members: [],
      skills: [],
      source: 'package',
      avatar: 'avatars/expert.png',
    },
    {
      kind: 'expert',
      id: 'ws-backend-architect',
      lead: 'backend-expert',
      displayName: '后端架构师',
      displayDescription: '深耕分布式系统和高并发架构',
      tags: ['后端架构', '微服务'],
      quickPrompts: ['优化数据库架构和查询性能'],
      members: [],
      skills: [],
      source: 'package',
      avatar: 'agents/avatars/ws-backend-architect.png',
      workspaceId: 'w1',
    },
  ],
  teams: [],
};

function cardOf(id: string) {
  const found = asSummonCatalog(REPLY).experts.find((one) => one.id === id);
  if (found === undefined) {
    throw new Error(`用例前提不成立：清单里没有 ${id}`);
  }
  return found;
}

describe('召唤目录：两种来源的头像引用', () => {
  it('随仓那一条的引用仍以包 id 为键——这一路一个字节都没改', () => {
    expect(cardAvatarOf(cardOf('ui-designer'))).toEqual({
      id: 'ui-designer',
      path: 'avatars/expert.png',
    });
    /* 取字节那一侧据此走包那条路：不是工作区来的，就没有工作区可言。 */
    expect(avatarWorkspaceOf({ id: 'ui-designer', path: 'avatars/expert.png' })).toBeUndefined();
  });

  it('自建那一条的引用带得出它住在哪个工作区，路径原样不动', () => {
    const ref = cardAvatarOf(cardOf('ws-backend-architect'));

    expect(ref?.path).toBe('agents/avatars/ws-backend-architect.png');
    /*
     * **判据是"读得回工作区 id"，不是"字符串长什么样"**：前缀怎么拼是
     * `summon-catalog.ts` 自己的事，而合成与解析必须互为反面——改了一边没改另一边
     * 不会报错，只会让全部自建头像取不到。
     */
    expect(ref === undefined ? undefined : avatarWorkspaceOf(ref)).toBe('w1');
    /* **不许原样用档案标识当键**：那会与同名的包撞在同一条取图路上。 */
    expect(ref?.id).not.toBe('ws-backend-architect');
  });

  it('两个工作区里同名的头像不共用缓存键', () => {
    const here = cardAvatarOf(cardOf('ws-backend-architect')) ?? { id: '', path: '' };
    const there = cardAvatarOf({ ...cardOf('ws-backend-architect'), workspaceId: 'w2' }) ?? {
      id: '',
      path: '',
    };

    /*
     * 缓存键是 `<id>/<path>`（`avatar-source.ts`），而两个工作区各有一份
     * `agents/avatars/<同名>.png` 是常态。键不含工作区的后果是切完工作区
     * 看到上一个工作区那张脸——取图没失败，所以一个字都不报。
     */
    expect(here.path).toBe(there.path);
    expect(avatarKeyOf(here)).not.toBe(avatarKeyOf(there));
    expect(avatarWorkspaceOf(there)).toBe('w2');
  });

  it('自建 Agent 按它派活时的专家名进那张「agent 名 → 头像」的表', () => {
    const table = avatarsByAgentOf(asSummonCatalog(REPLY));

    /*
     * 转录里的子代理行、活动面板那几处手里只有一个专家名（`GuiRow.expert`），
     * 这张表是它们唯一的落点。自建 Agent 派出去时用的是 `expert` 那一格，
     * 落成 `lead` 走到这里；对不上号的现象是那几行永远画兜底图标。
     */
    expect(table.get('backend-expert')?.path).toBe('agents/avatars/ws-backend-architect.png');
    expect(table.get('ui-designer')?.id).toBe('ui-designer');
  });

  it('没设头像的那一条没有引用，且不因此少掉别的身份数据', () => {
    const bare = { ...cardOf('ws-backend-architect'), avatar: undefined };

    /* D5：没设头像走字母/兜底那一路，**不摆任何「未设头像」的标记**——这一层的
     * 表达就是"没有引用"，而不是一个指向约定路径的假引用。 */
    expect(cardAvatarOf(bare)).toBeUndefined();
    expect(bare.tags).toEqual(['后端架构', '微服务']);
    expect(bare.quickPrompts).toEqual(['优化数据库架构和查询性能']);
  });
});
