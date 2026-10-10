/**
 * **清单里的头像要产出来，且只能是包根之下的一条相对路径。**
 *
 * ## 为什么这一栏此前不产出，以及为什么现在要
 *
 * `package-display.ts` 上曾写着「头像一张都没进仓（实测：`packages/topos-experts/assets`
 * 下零个图片文件）。产出它就是产出一条取不到的路径」。**那句话今天是假的**：随仓资产
 * 里有 41 张头像。而「取不到」正是因为没有任何一处代码读得到这一栏——理由与现象
 * 互为因果，谁都不动它。
 *
 * ## 两条判据，缺一条都会绿着放过一个坏形态
 *
 *  1. **产出**：包级那一栏与 `members[]` 里每一位那一栏都要出来。少了后者，一个团队
 *     的成员在界面上全是同一枚兜底图标，而清单里明明一人一张脸。
 *  2. **越界当场抛**：`../../../etc/passwd` 这种写法要死在解析这一层，**不是**等到
 *     宿主按它去读盘。清单来自第三方包，而宿主那一侧另有一套自己的判定——两套「哪些
 *     写法算越界」必然漂移，漂松的方向是拿包外的文件冒充一张头像。
 */
import { describe, expect, it } from 'vitest';

import { parseExpertPackage } from '@/expert/package';
import { ExpertError } from '@/expert/types';

const SOURCE = '/plugins/ui-designer/expert.json';

function agentPackage(extra: Readonly<Record<string, unknown>> = {}): string {
  return JSON.stringify({
    name: 'ui-designer',
    version: '1.0.1',
    description: '界面设计专家',
    expertType: 'agent',
    agentName: 'ui-designer',
    agents: ['./agents/ui-designer.md'],
    ...extra,
  });
}

function teamPackage(members: readonly Record<string, unknown>[]): string {
  return JSON.stringify({
    name: 'product-strategy-team',
    version: '1.0.0',
    description: '产品战略团队',
    expertType: 'team',
    agents: './agents/',
    teamInfo: { leadAgent: 'team-lead', memberAgents: ['requirement-analyst'] },
    members,
    avatar: './avatars/squad.png',
  });
}

describe('清单里的头像', () => {
  it('包级那一栏产出来，且路径已经归一（`./avatars/x.png` → `avatars/x.png`）', () => {
    const manifest = parseExpertPackage(SOURCE, agentPackage({ avatar: './avatars/expert.png' }));

    expect(manifest.avatar).toBe('avatars/expert.png');
  });

  it('没写就是没有——本层不替它猜一条约定路径', () => {
    const manifest = parseExpertPackage(SOURCE, agentPackage());

    expect(manifest.avatar).toBeUndefined();
  });

  /**
   * **每一位各有各的脸。** 只产出包级那一栏的话，一个团队的成员在详情弹窗里全是
   * 同一枚兜底图标，而清单里一人一张——而那个形态不会有任何一处报错。
   */
  it('members 里每一位那一栏也产出来', () => {
    const manifest = parseExpertPackage(
      SOURCE,
      teamPackage([
        { id: 'team-lead', name: '舵手', avatar: 'avatars/team-lead.png' },
        { id: 'requirement-analyst', name: '析客' },
      ]),
    );

    expect(manifest.people.get('team-lead')?.avatar).toBe('avatars/team-lead.png');
    // 没写的那一位是**没有这一栏**，不是一行空值——界面据此退到兜底图标。
    expect(manifest.people.get('requirement-analyst')?.avatar).toBeUndefined();
    expect(manifest.avatar).toBe('avatars/squad.png');
  });

  it('越出包根的路径当场抛，不留给宿主去读', () => {
    expect(() => parseExpertPackage(SOURCE, agentPackage({ avatar: '../../etc/passwd' }))).toThrow(
      ExpertError,
    );
    expect(() =>
      parseExpertPackage(SOURCE, teamPackage([{ id: 'team-lead', avatar: '../../../secret.png' }])),
    ).toThrow(ExpertError);
  });

  /**
   * **不是字符串就抛，不静默丢掉。** 一份把 `avatar` 写成 `{en, zh}` 的清单
   * （那批资产的其它展示面全是这个形态）在静默实现下会「没有头像」，
   * 而作者看着自己写的那一行找不出原因。
   */
  it('写成双语对象时抛，而不是当成没写', () => {
    expect(() =>
      parseExpertPackage(SOURCE, agentPackage({ avatar: { zh: 'a.png', en: 'b.png' } })),
    ).toThrow(ExpertError);
  });
});
