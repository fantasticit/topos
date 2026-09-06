/**
 * **成员卡与留言卡都得有高度上限。**
 *
 * 实测形态（用户 Windows 真机）：派出去的成员写回一份 PRD 级别的结论，那张卡在对话流
 * 里一路撑到几屏高——上下翻很久才翻得过去一位成员，而黑板卡上本该一眼看到的
 * "谁在干、干成了没有"（`.meta` 那一行）被顶到了屏幕外。原话是「teamboard 没有限制
 * 高度，导致异常高」。
 *
 * 根因不在内容，在这条布局链上**没有一处会替它兜底**：`.expert` 是 flex 列但没有
 * `max-height`，`.content`（`MarkdownBody` 的宿主）既没有滚动也没有 `min-height: 0`，
 * 而它的内容长度按定义是不受控的——成员写多长就是多长。`.entry`（黑板留言）同源，
 * 它连 flex 都不是。
 *
 * ## 这一层守什么、不守什么
 *
 * 这个包跑在 jsdom 上，而 jsdom **不做布局**——`getBoundingClientRect` 全是 0，
 * "卡片到底有多高"在这里量不出来。所以这条用例守的是**规则在不在**，不是渲染结果。
 * 同一条坦白 `answer-card-height.test.ts` 与 `test/css-cascade.ts` 都写过。
 *
 * 它仍然杀得死真正会复发的那几个变异：把 `max-height` 删掉、把滚动挪到整张卡上
 * （那样抬头那一行会跟着滚走，与顶出屏幕没有区别）、或者漏掉 `min-height: 0`
 * （flex 子项的缺省 `min-height: auto` 会让上限彻底失效，而屏幕上毫无破绽）。
 *
 * ## 它守不住什么（独立评审指出，如实记着）
 *
 * 断的是**这几行声明还在不在**，不是"卡片会不会撑破"。两个直接后果：
 *
 *  - **等效改写会误报**：换成 `clamp()`、把上限挪到 `.roster` 的行高上、改用 `contain`
 *    ——屏幕上一样不撑破，这里全红。
 *  - **抵消式的回归抓不到**：给 `.expert` 补一条 `min-height` 把上限顶回去，这里全绿。
 *
 * `blockOf` 用 `indexOf('.x {')` 取**首次出现**，因此将来若出现排在前面的
 * `.a .content {` 这类选择器，它会静默取错块。今天这份文件里没有这种碰撞。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const srcDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src');
const CSS = readFileSync(
  path.join(srcDir, 'features/conversation/ui/activity/team-board.module.css'),
  'utf8',
);

/**
 * 一个选择器那一块的声明正文。
 *
 * **取第一次出现**，因此写断言时要挑那个独立块排在派生块前面的选择器
 * （`.reason` 的独立块在 `.expert[data-member-status='failed'] .reason` 之前）。
 */
function blockOf(selector: string): string {
  const at = CSS.indexOf(`${selector} {`);
  if (at === -1) {
    return '';
  }
  const from = CSS.indexOf('{', at);
  return CSS.slice(from + 1, CSS.indexOf('}', from)).replace(/\s+/g, ' ');
}

describe('团队看板的高度', () => {
  it('成员卡有上限——没有它，结论写长一点就撑到几屏高', () => {
    expect(blockOf('.expert')).toMatch(/max-height:\s*\S+/);
  });

  it('黑板留言卡同样有上限——它与成员结论同源，长度一样不受控', () => {
    expect(blockOf('.entry')).toMatch(/max-height:\s*\S+/);
  });

  /**
   * **滚动条长在正文上，不是长在整张卡上。**
   *
   * 给整张卡加 `overflow-y` 也能不溢出，但那样 `.meta` 那一行（谁 / 用谁的本事 /
   * 什么状态）会跟着滚走——而它恰恰是这张卡上最该一眼读到的东西。
   */
  it('会变长的那部分自己滚，且真的收缩得下去', () => {
    const content = blockOf('.content');
    expect(content).toMatch(/overflow-y:\s*auto/);
    // flex 子项的缺省 `min-height: auto` 会让上面那两条上限彻底失效。
    expect(content).toMatch(/min-height:\s*0/);
  });

  it('抬头那一行永不收缩：结论再长，谁在干、什么状态也得留在卡上', () => {
    expect(blockOf('.meta')).toMatch(/flex-shrink:\s*0/);
  });

  /**
   * 收场原因是跑砸那张卡上**唯一必须被读到**的内容（`TeamBoard.tsx` 的 `.reason`
   * 那段说明）。它不许被正文挤没，但它自己也可能是一长串异常堆栈，所以是
   * 「不收缩 + 自己有上限」两条一起，不是只给 `flex-shrink: 0`。
   */
  it('收场原因不被挤掉，但它自己也不许无限长', () => {
    const reason = blockOf('.reason');
    expect(reason).toMatch(/flex-shrink:\s*0/);
    expect(reason).toMatch(/max-height:\s*\S+/);
    expect(reason).toMatch(/overflow-y:\s*auto/);
  });

  it('两张卡自己都不滚——滚了抬头那一行就跟着走了', () => {
    expect(blockOf('.expert')).not.toMatch(/overflow-y:\s*(auto|scroll)/);
    expect(blockOf('.entry')).not.toMatch(/overflow-y:\s*(auto|scroll)/);
  });

  /**
   * `.entry` 原本不是 flex（只是 `padding` + `border`），而 `.content` 那条
   * `min-height: 0` 只对 flex 子项有意义。不立成列的话，留言卡的上限一样是空转。
   */
  it('留言卡立成列，上限才管得住里面那块正文', () => {
    const entry = blockOf('.entry');
    expect(entry).toMatch(/display:\s*flex/);
    expect(entry).toMatch(/flex-direction:\s*column/);
  });

  it('这几块都真的存在——选择器改了名，上面几条不许悄悄变成空转', () => {
    for (const selector of ['.expert', '.entry', '.content', '.meta', '.reason']) {
      expect(blockOf(selector).trim()).not.toBe('');
    }
  });
});
