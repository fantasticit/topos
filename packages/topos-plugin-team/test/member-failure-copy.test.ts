/**
 * **一条成员没跑成时，屏幕上那段话的结构。**
 *
 * 现场原文（`work/blackboard/events-00000.jsonl`，逐字）：
 *
 * ```
 * （未正常收尾：成员执行时出错：Claude Code 的这一轮被中断，结论没能交回。。这一条工作项
 *   没有产出，可重新指派给该成员，或改交给另一位。）
 * ```
 *
 * 三处缺陷，各对应下面一条用例：
 *
 *  1. **双句号**——执行方那句话已经收了尾，团队这一层又补一个；
 *  2. **同一件事说三遍**——「重新指派」在一段里出现三次；
 *  3. **唯一产出被括号降级**——跑砸时结论是空串，那段话是这一轮唯一的产出，
 *     却被无条件套进「（未正常收尾：…）」里，而括号是次要信息的记号。
 *
 * **断的是结构不是文案**（`control/rules/user-facing-copy.md` 明令禁止断言具体措辞）：
 * 终止标点不许连着两个、执行方那句原话只许出现一次、下一步那一段与详情无关且只出现一次、
 * 唯一产出不许被包在一对括号里。任何一次正常的措辞改进都不会红。
 */
import { describe, expect, it } from 'vitest';

import { memberBoardBody, memberFailureReason } from '@/member-failure';

/** 执行方给出的那句话——它自己就收了尾，产线形态如此。 */
const DETAIL = 'Claude Code 的这一轮在交回结论前被停止。';

describe('成员失败说明的结构', () => {
  it('没有连着两个终止标点', () => {
    const reason = memberFailureReason(DETAIL);

    expect(/[。.！!？?；;][。.！!？?；;]/u.test(reason)).toBe(false);
  });

  it('执行方那句原话只出现一次', () => {
    const detail = '端点拒绝了这次请求：凭据无效';
    const reason = memberFailureReason(detail);

    expect(reason.split(detail).length - 1).toBe(1);
  });

  /**
   * **下一步只说一遍。** 判据是它与详情无关：换一句详情，尾巴一字不变；而在同一段里，
   * 那条尾巴只出现一次。写成三遍的版本在这里当场红，而换一种措辞不会。
   */
  it('下一步那一段与详情无关，且在同一段里只出现一次', () => {
    const one = memberFailureReason('甲说不清');
    const two = memberFailureReason('乙也说不清');
    const tail = one.slice(one.indexOf('甲说不清') + '甲说不清'.length);

    expect(tail.trim().length > 0).toBe(true);
    expect(two.endsWith(tail)).toBe(true);
    expect(one.split(tail).length - 1).toBe(1);
  });

  /**
   * **上一条挡不住「说两遍」**——实测：把下一步那一段原样拼两遍，上一条零红，因为它量的是
   * 整条尾巴，而整条尾巴仍然只出现一次。判据因此下沉一层：**按句切开，没有两句是一样的。**
   * 这正是现场那段话的病（「重新指派」三次），也不碰任何一句的措辞。
   */
  it('同一句话不在同一段里出现第二次', () => {
    const sentences = memberFailureReason('端点拒绝了这次请求：凭据无效')
      .split(/[。．.！!？?]/u)
      .map((one) => one.trim())
      .filter((one) => one !== '');

    expect(new Set(sentences).size).toBe(sentences.length);
  });

  /**
   * **有部分结论时不说「没有产出」。** 成员跑到一半被停时 `summary` 并不空，黑板上那条会
   * 先列结论、再接这段说明——「以下是结论……这一项没有产出」自相矛盾。判据是两种情形
   * 的下一步不是同一句，且部分结论的正文不混进说明里。
   */
  it('有部分结论与没有产出时，下一步不是同一句', () => {
    const empty = memberFailureReason(DETAIL, '');
    const partial = memberFailureReason(DETAIL, '已经拆到渠道，前三名见表。');

    expect(empty).not.toBe(partial);
    expect(empty.startsWith(DETAIL)).toBe(true);
    expect(partial.startsWith(DETAIL)).toBe(true);
    // 部分结论的正文不进这段说明：它另有落点（`memberBoardBody` 排在说明之前）。
    expect(partial).not.toContain('已经拆到渠道');
  });

  it('详情没自带终止标点时也收得了尾', () => {
    const reason = memberFailureReason('端点拒绝了这次请求');

    expect(/[。.！!？?]$/u.test(reason)).toBe(true);
    expect(/[。.！!？?；;][。.！!？?；;]/u.test(reason)).toBe(false);
  });
});

describe('黑板上那一条的结构', () => {
  it('没有结论时，说明本身就是这一条的正文，不被括号降级', () => {
    const body = memberBoardBody('', '成员执行出错：端点拒绝了这次请求。请重新指派。');

    expect(body.startsWith('（')).toBe(false);
    expect(body.endsWith('）')).toBe(false);
    expect(body.trim()).toBe(body);
  });

  it('有结论时说明排在结论之后，两段都在', () => {
    const body = memberBoardBody('已经拆到渠道，前三名见表。', '这一项在收尾前被停止。');

    expect(body.includes('已经拆到渠道，前三名见表。')).toBe(true);
    expect(body.includes('这一项在收尾前被停止。')).toBe(true);
    expect(body.indexOf('已经拆到渠道')).toBeLessThan(body.indexOf('这一项在收尾前被停止'));
  });

  it('一切正常时正文就是结论本身', () => {
    expect(memberBoardBody('已经拆到渠道。', undefined)).toBe('已经拆到渠道。');
  });
});
