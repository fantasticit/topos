/**
 * **作答卡问得再长，也得按得到提交。**
 *
 * 实测形态：`ask_user` 带一段长提问时，那张卡往下顶出视口，`.cardFoot` 里的提交
 * 按钮与 `.pager` 里的取消一起消失——用户既批不了也拒不了，只能重启客户端。
 *
 * 根因不在卡片自己，在它住的那条布局链上**没有一处会替它兜底**：
 * `.dock` 是 `flex-shrink: 0`（不让位）、`.shell` 是 `overflow: hidden`（溢出直接
 * 裁掉，且滚不到），而 `.card` 自己没有高度上限。Chrome 实测（60 行提问、600px 高
 * 的壳）：**提交按钮底边超出壳底 845px**；补上上限与滚动之后它回到壳内。
 *
 * ## 这一层守什么、不守什么
 *
 * 这个包跑在 jsdom 上，而 jsdom **不做布局**——`getBoundingClientRect` 全是 0，
 * "按钮还在不在屏幕上"在这里量不出来。所以这条用例守的是**规则在不在**，不是渲染
 * 结果；渲染结果由 Chrome 量过（上面那个数字）。同一条坦白 `test/css-cascade.ts`
 * 与 `skill-install-path-wraps.test.ts` 都写过。
 *
 * 它仍然杀得死真正会复发的那几个变异：把 `max-height` 删掉、把滚动从正文挪到整张
 * 卡上（那样提交按钮会跟着滚走，和按不到没有区别）、或者漏掉 `min-height: 0`
 * （flex 子项的缺省 `min-height: auto` 会让上限彻底失效，而屏幕上毫无破绽）。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const srcDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../src');
const CSS = readFileSync(path.join(srcDir, 'composer-answer.module.css'), 'utf8');

/** 一个类选择器那一块的声明正文。这份文件里没有媒体查询，也没有同名的第二块。 */
function blockOf(selector: string): string {
  const at = CSS.indexOf(`${selector} {`);
  if (at === -1) {
    return '';
  }
  const from = CSS.indexOf('{', at);
  return CSS.slice(from + 1, CSS.indexOf('}', from)).replace(/\s+/g, ' ');
}

describe('作答卡的高度', () => {
  it('整张卡有上限——没有它，问得长一点就顶出视口', () => {
    expect(blockOf('.card')).toMatch(/max-height:\s*\S+/);
  });

  /**
   * **滚动条长在正文上，不是长在整张卡上。**
   *
   * 给整张卡加 `overflow-y` 也能不溢出，但那样提交按钮会跟着一起滚走——一张要滚到
   * 底才找得到按钮的卡，和按不到没有区别。这条断言把这个区别钉住。
   */
  it('会变长的那部分自己滚，且真的收缩得下去', () => {
    const prompt = blockOf('.prompt');
    expect(prompt).toMatch(/overflow-y:\s*auto/);
    // flex 子项的缺省 `min-height: auto` 会让上面那条上限彻底失效。
    expect(prompt).toMatch(/min-height:\s*0/);
    expect(blockOf('.cardHead')).toMatch(/min-height:\s*0/);
  });

  it('动作那一行永不收缩：正文再长，提交也得留在屏幕上', () => {
    expect(blockOf('.cardFoot')).toMatch(/flex-shrink:\s*0/);
  });

  it('整张卡自己不滚——滚了提交按钮就跟着走了', () => {
    expect(blockOf('.card')).not.toMatch(/overflow-y:\s*(auto|scroll)/);
  });

  it('这几块都真的存在——选择器改了名，上面几条不许悄悄变成空转', () => {
    for (const selector of ['.card', '.prompt', '.cardHead', '.cardFoot']) {
      expect(blockOf(selector).trim()).not.toBe('');
    }
  });
});
