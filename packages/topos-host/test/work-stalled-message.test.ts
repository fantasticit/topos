/**
 * **一条工作项停摆时，宿主对用户说的那句话。**
 *
 * 这是「停摆出口报警」唯一的出口（`work-executors.ts` 的 `onStalled` → `onProblem`），
 * 因此它是用户在这条路上能读到的全部。它此前有两处违反 `rules/user-facing-copy.md`：
 *
 *  1. **原始派发键直接抛给用户**——`assignee` 在线上是 `topos.team.member` /
 *     `topos.subagent` 这样的内部标识，而界面那一侧早就有一张中文表
 *     （`topos-app/src/process-names.ts` 的 `ASSIGNEE_LABELS`）。宿主没用上它，于是
 *     同一件事在转录卡片上写「团队成员」、在这条报警里写 `topos.team.member`；
 *  2. **「执行体」与「联系部署方」**——前者是代码里的词，后者是一个本仓一处都说不出
 *     渠道在哪的动作（规则里点名的三个反例之一就是「联系技术支持」）。
 *
 * **判据一律是结构，不是措辞**（`topos/no-presentation-assertion`）：这句话里出现没出现
 * 内部标识、有没有一个用户此刻真做得到的下一步。改写措辞不会误红，把标识重新泄回去、
 * 或者把下一步删掉才红。
 */
import { describe, expect, it } from 'vitest';

import { MEMBER_ASSIGNEE_KIND } from '@topos/plugin-team';
import { SUBAGENT_ASSIGNEE_KIND } from '@topos/plugin-subagent';

import { stalledMessage } from '@/work-executors.js';

/** 线上真会出现的那几个 `assignee`：两支带命名空间的信封 + 后台作业。 */
const KEYS = [MEMBER_ASSIGNEE_KIND, SUBAGENT_ASSIGNEE_KIND, 'job'] as const;

describe('停摆报警：一个内部标识都不许抛给用户', () => {
  it.each(KEYS)('未登记执行者（%s）时不把派发键原样念出来', (assignee) => {
    const said = stalledMessage({ kind: 'unregistered', workId: 'w1', assignee });

    expect(said).not.toContain(assignee);
    expect(said).toContain('w1');
  });

  it.each(KEYS)('启动失败（%s）时同样不念派发键，但保留端口给的原始错误', (assignee) => {
    const said = stalledMessage({
      kind: 'start-failed',
      workId: 'w1',
      assignee,
      message: 'ENOENT',
    });

    expect(said).not.toContain(assignee);
    expect(said).toContain('ENOENT');
  });

  /**
   * **认不出的分类原样透传**，与 `assigneeLabelOf` 同一条裁决：`assignee` 在协议里是
   * 不透明字符串，将来长出新值时一个陌生的词比一个被吞掉的状态强得多——硬编一句
   * 「未知执行者」会让用户连拿去搜的词都没有。
   */
  it('将来长出来的分类原样出现，而不是被吞成一句「未知」', () => {
    const said = stalledMessage({
      kind: 'unregistered',
      workId: 'w1',
      assignee: 'topos.future.thing',
    });

    expect(said).toContain('topos.future.thing');
  });
});

describe('停摆报警：说得出一个此刻真做得到的下一步', () => {
  /**
   * 规则里三条真发生过的反例之一是「叫用户联系技术支持，而本仓没有一处说得出支持
   * 渠道在哪」。「联系部署方」是同一个形状：读到它的人做不了任何事。
   */
  it.each(KEYS)('不把用户推去一个说不出渠道的对象（%s）', (assignee) => {
    const said = stalledMessage({ kind: 'unregistered', workId: 'w1', assignee });

    for (const dead of ['联系部署方', '联系技术支持', '联系管理员']) {
      expect(said).not.toContain(dead);
    }
  });

  it.each(KEYS)('两种停摆都指向界面上真有的那个位置（%s）', (assignee) => {
    for (const said of [
      stalledMessage({ kind: 'unregistered', workId: 'w1', assignee }),
      stalledMessage({ kind: 'start-failed', workId: 'w1', assignee, message: 'ENOENT' }),
    ]) {
      // 「任务列表」是这张卡在转录里的名字（`topos-app/src/process-names.ts`）。
      expect(said).toContain('任务列表');
    }
  });
});
