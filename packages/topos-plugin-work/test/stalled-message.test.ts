/** 迁移后的停摆诊断仍保留四种善后结果与可操作的下一步。 */
import { describe, expect, it } from 'vitest';

import { rollbackNote, stalledMessage, type StalledRollback } from '@/stalled';

/** 线上真会出现的那几个 `assignee`：两支带命名空间的信封 + 后台作业。 */
const KEYS = ['opaque.member', 'opaque.worker', 'job'] as const;

/** 善后的四种结局。**这句话现在由停摆 + 善后两半拼成**，两半都要说得出下一步。 */
const ROLLBACKS: readonly StalledRollback[] = [
  { kind: 'rolled-back' },
  { kind: 'kept', why: 'running' },
  { kind: 'kept', why: 'changed' },
  { kind: 'failed', message: '写入被拒' },
];

const ROLLED_BACK: StalledRollback = { kind: 'rolled-back' };

describe('停摆报警：一个内部标识都不许抛给用户', () => {
  it.each(KEYS)('未登记执行者（%s）时不把派发键原样念出来', (assignee) => {
    const said = stalledMessage({ kind: 'unregistered', workId: 'w1', assignee }, ROLLED_BACK);

    expect(said).not.toContain(assignee);
    expect(said).toContain('w1');
  });

  it.each(KEYS)('启动失败（%s）时同样不念派发键，但保留端口给的原始错误', (assignee) => {
    const said = stalledMessage(
      {
        kind: 'start-failed',
        workId: 'w1',
        assignee,
        message: 'ENOENT',
      },
      ROLLED_BACK,
    );

    expect(said).not.toContain(assignee);
    expect(said).toContain('ENOENT');
  });

  it('未来的不透明分类也不冒充产品名称', () => {
    const said = stalledMessage(
      {
        kind: 'unregistered',
        workId: 'w1',
        assignee: 'topos.future.thing',
      },
      ROLLED_BACK,
    );

    expect(said).not.toContain('topos.future.thing');
  });
});

describe('停摆报警：说得出一个此刻真做得到的下一步', () => {
  /**
   * 规则里三条真发生过的反例之一是「叫用户联系技术支持，而本仓没有一处说得出支持
   * 渠道在哪」。「联系部署方」是同一个形状：读到它的人做不了任何事。
   */
  it.each(KEYS)('不把用户推去一个说不出渠道的对象（%s）', (assignee) => {
    const said = stalledMessage({ kind: 'unregistered', workId: 'w1', assignee }, ROLLED_BACK);

    for (const dead of ['联系部署方', '联系技术支持', '联系管理员']) {
      expect(said).not.toContain(dead);
    }
  });

  it.each(KEYS)('两种停摆都指向界面上真有的那个位置（%s）', (assignee) => {
    for (const rollback of ROLLBACKS) {
      for (const said of [
        stalledMessage({ kind: 'unregistered', workId: 'w1', assignee }, rollback),
        stalledMessage(
          { kind: 'start-failed', workId: 'w1', assignee, message: 'ENOENT' },
          rollback,
        ),
      ]) {
        // 「任务列表」是这张卡在转录里的名字（`topos-app/src/process-names.ts`）。
        expect(said).toContain('任务列表');
      }
    }
  });
});

/**
 * **善后那半句：四种结局说的必须是四件不同的事。**
 *
 * 判据是结构不是措辞：只断言"这四句两两不同"，改写措辞不会误红，而把其中两支合并
 * （最容易发生的那种偷懒——「反正都是没跑起来」）当场红。
 *
 * 合并的代价具体而明确：一条**已经记成失败、名额已经让开**的项与一条**还停在进行中**
 * 的项，用户下一步要做的事完全相反；而一条**此刻真有人在跑**的项，用户唯一该做的是
 * 别动它。
 */
describe('善后报警：四种结局各自说得出一个不同的下一步', () => {
  it('四句话两两不同', () => {
    const said = ROLLBACKS.map((rollback) => rollbackNote(rollback));

    expect(new Set(said).size).toBe(ROLLBACKS.length);
  });

  it('回滚成功那一句不再说它「停留在进行中」——那句话此刻是假的', () => {
    expect(rollbackNote({ kind: 'rolled-back' })).not.toContain('停留在「进行中」');
  });

  it('回滚没做成时如实说它仍停在进行中，并带上原因', () => {
    const said = rollbackNote({ kind: 'failed', message: 'open-children' });

    expect(said).toContain('停留在「进行中」');
    expect(said).toContain('open-children');
  });
});
