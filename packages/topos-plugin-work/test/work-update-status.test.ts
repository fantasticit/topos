/**
 * `work_update` 的 `status` 那一格：**规则要在动手之前看得见**，不是撞上去才说。
 *
 * ## 这几条守的是同一次实测事故的另外两下
 *
 * 用户那次长任务里，模型在工作项状态上连撞两次：
 *
 *  - 从 `failed` 直接改 `in_progress` —— 被 `illegal-transition` 拒。规则本身是对的
 *    （`tree.ts` 的跳变表里三个终态的行是空的：「这一项其实还没完」是个决定，
 *    得有人明确地下），但模型是在**被拒之后**才知道有这条规则；
 *  - 把 `pending` 置为 `blocked` 而没带 `blockReason` —— 被拒。注意这一条**不是**
 *    跳变非法：`pending → blocked` 在跳变表里完全合法，缺的是那个必填字段。
 *
 * 第二条的机理与 `work-create-assignee.test.ts` 里那次事故**逐字同构**：`status` 与
 * `blockReason` 是两个平级入参，而"置为 blocked 时必填"这句话只写在 `blockReason`
 * 自己那一格里。模型填 `status` 的当下读的是 `status` 的说明，那里只有一句
 * 「新状态：pending / in_progress / …」——把取值念了一遍，一个字的规则都没有。
 *
 * 那次事故的裁决已经写下来了：**要带的字段写进模型正在填的那一格**。这里照办。
 *
 * 判据落在 `inputSchema`——模型看得见的就是这一层。
 */
import { describe, expect, it } from 'vitest';

import { createWorkTools } from '@/tools';
import type { Tool } from '@core/tools/types';
import type { WorkStore } from '@/types';

/** 只读 schema，碰存储就是错的。 */
const NEVER_TOUCHED: WorkStore = {
  load(): never {
    throw new Error('只读 schema 时不该碰存储');
  },
  apply(): never {
    throw new Error('只读 schema 时不该碰存储');
  },
};

/** `work_update` 的 `status` 那一格。 */
function statusSchema(): Record<string, unknown> {
  const tools = createWorkTools({ store: NEVER_TOUCHED, assignees: [] });
  const update = tools.find((one) => one.name.includes('update')) as Tool;
  return update.inputSchema.properties.status as Record<string, unknown>;
}

describe('work_update 的 status 说明要讲转换规则，不只是念一遍取值', () => {
  /**
   * **终态出去的唯一通路是 `reopen`。**
   *
   * `reopen` 那一格自己说了"把一个已终结的项重新打开"，但那是从 `reopen` 的角度写的
   * ——它回答"这一格是干什么的"，没回答"我想改一个 failed 项的状态该怎么办"。
   * 模型是带着后一个问题来填 `status` 的。
   */
  it('说得出终态要先 reopen', () => {
    const description = String(statusSchema().description);

    expect(description).toContain('reopen');
    expect(description).toMatch(/终态|已终结|done|failed/);
  });

  /**
   * **`blocked` 要带 `blockReason`。**
   *
   * 这一条与终态那条性质不同：它不是跳变规则，是必填字段。写在这里的理由是
   * 「模型正在填的是 `status`」——与 `assignee` 那次事故同一条裁决。
   */
  it('说得出置为 blocked 必须同时带 blockReason', () => {
    const description = String(statusSchema().description);

    expect(description).toContain('blocked');
    expect(description).toContain('blockReason');
  });

  /**
   * **取值清单不能因为加了规则就丢掉。**
   *
   * 这一格原本唯一的作用就是列出合法取值。补规则不是替换它——两件事都要在。
   */
  it('取值清单仍然完整', () => {
    const description = String(statusSchema().description);

    for (const status of ['pending', 'in_progress', 'blocked', 'done', 'failed', 'cancelled']) {
      expect(description).toContain(status);
    }
  });
});
