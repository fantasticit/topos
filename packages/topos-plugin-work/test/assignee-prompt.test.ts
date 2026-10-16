/**
 * **工作项那一节必须讲 `assignee`。**
 *
 * ## 这条用例钉的是什么
 *
 * 用户报的现象：「虽然启用了 subagent、team、workflow，但是 agent 面对任务时根本不会
 * 主动触发」。查下来机制一样不缺——`work_create` 的 `assignee` 就是"这一项由谁执行"
 * 的决定点，取值还按本次装配真的装着的执行者动态生成。
 *
 * 缺的只有一句话：**这一节从头到尾没提过 `assignee`**。模型于是把工作项当成一张
 * 待办清单，一件一件自己做完——它不知道那一格是干什么的，也就不会去想"这件事该不该
 * 交出去"。
 *
 * 判据落在"这一节点了那个字段的名"上，不断言措辞：措辞会改，而"讲没讲这件事"是
 * 那次改动的全部内容。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const PROMPTS_DIR = path.join(fileURLToPath(new URL('.', import.meta.url)), '..', 'prompts');

describe('工作项那一节', () => {
  const text = readFileSync(path.join(PROMPTS_DIR, '50-work.md'), 'utf8');

  it('点了 `assignee` 的名——模型要在建项的当下就想"谁来做"', () => {
    expect(text).toContain('assignee');
  });

  /**
   * **`self` 要被明写成"其中一个选项"**。不写这一句，"自己做"就是默认值，
   * 而默认值不会被审视——那正是用户看到的形态。
   */
  it('明说 self 是一个选择，不是缺省', () => {
    expect(text).toContain('self');
  });

  /**
   * **判据不在这一节里，这一节只负责把人指过去。**
   *
   * 这条断言此前是 `toContain('互不依赖')`——因为那时这一节自己列了一份"什么形态
   * 该派出去"的清单。而 `66-subagent.md` 里**逐字**有同一份清单：同样的四条形态、
   * 同样的三条反例，连"从头到尾一件一件手做"这种句子都一样。同一件事两份实现，
   * 正是本仓最忌讳的形态，而这次是同一个人在一次改动里造出来的。
   *
   * 现在判据归各能力块自己那一节（派子代理的判据在子代理那节，派成员的在团队那节），
   * 这一节只讲 `assignee` 这个机制本身。此前这里还断言一句「见各自那一节」的指路——
   * 那句话在没装任何派发能力块时指向空处，`topos-prompt-hygiene-and-web-access` 把它删了，
   * 这里只剩"清单没有回来"这一半。
   */
  it('不自己列判据', () => {
    // 清单真的搬走了：这一节里不该再出现那几条形态的措辞。
    expect(text).not.toContain('互不依赖');
  });
});
