import { describe, expect, it } from 'vitest';

import {
  REPETITION_ANSWER_MIN_SPAN,
  REPETITION_CHECK_STRIDE,
  REPETITION_MIN_REPEATS,
  REPETITION_MIN_SPAN,
  createRepetitionGuard,
  findRepetitionLoop,
} from '@/model/degenerate';

/** 用户实测截图里的那一段：四句一周期，推理流里无限打转。 */
const OBSERVED = 'Writing.\n\nLet me write.\n\nGo.\n\nOK.\n\n';

/** 一段每句都不一样的正常推理，长度随意取。 */
function varied(length: number): string {
  let text = '';
  for (let index = 0; text.length < length; index += 1) {
    text += `第 ${String(index)} 步：检查 slide-${String(index % 97)}.xml 的第 ${String(index * 7)} 行。\n`;
  }
  return text.slice(0, length);
}

describe('model/degenerate 周期重复的判定', () => {
  it('实测那段四句循环达到最小跨度即被认出，周期与次数如实给出', () => {
    const text = `${varied(800)}${OBSERVED.repeat(Math.ceil(REPETITION_MIN_SPAN / OBSERVED.length) + 1)}`;
    const loop = findRepetitionLoop(text);
    expect(loop?.period).toBe(OBSERVED.length);
    expect(loop?.repeats).toBeGreaterThanOrEqual(REPETITION_MIN_REPEATS);
  });

  it('重复但还没到最小跨度时不判——几行相同的分隔线不是循环', () => {
    const text = `${varied(800)}${OBSERVED.repeat(Math.floor(REPETITION_MIN_SPAN / OBSERVED.length) - 2)}`;
    expect(findRepetitionLoop(text)).toBeUndefined();
  });

  it('长周期要重复够次数才判：一段 600 字符的内容出现两遍不算', () => {
    const block = varied(600);
    expect(findRepetitionLoop(`${varied(3000)}${block}${block}`)).toBeUndefined();
    expect(findRepetitionLoop(block.repeat(REPETITION_MIN_REPEATS))?.period).toBe(600);
  });

  it('周期内部自己含重复片段时仍能找到真正的周期', () => {
    const unit = `${'同一句话反复说。'.repeat(6)}然后换一句。\n`;
    expect(findRepetitionLoop(unit.repeat(40))?.period).toBe(unit.length);
  });

  it('循环只在开头、结尾已经恢复正常时不判——看的是此刻的尾部', () => {
    expect(findRepetitionLoop(`${OBSERVED.repeat(100)}${varied(3000)}`)).toBeUndefined();
  });

  it('长篇但不重复的正文不判', () => {
    expect(findRepetitionLoop(varied(50_000))).toBeUndefined();
  });
});

describe('model/degenerate 流上的守卫', () => {
  it('回复正文里用户要的重复不判：罚抄一百遍、全零矩阵、长表格、分隔线', () => {
    const wanted = [
      'I will not talk in class.\n'.repeat(100),
      `${'0 '.repeat(40).trim()}\n`.repeat(30),
      `| 序号 | 值 |\n| --- | --- |\n${'| 0 | 0 |\n'.repeat(250)}`,
      '-'.repeat(2_100),
      `\`\`\`js\nconst table = [${'0, '.repeat(1_000)}];\n\`\`\`\n`,
    ];
    for (const text of wanted) {
      expect(createRepetitionGuard().check('answer', text)).toBeUndefined();
    }
  });

  it('同样的重复出在思考过程里就判：思考不会应用户要求去罚抄', () => {
    const text = 'I will not talk in class.\n'.repeat(100);
    expect(createRepetitionGuard().check('reasoning', text)?.period).toBe(26);
  });

  it('回复正文真的打转、打得够久时照样判', () => {
    const text = OBSERVED.repeat(Math.ceil(REPETITION_ANSWER_MIN_SPAN / OBSERVED.length) + 1);
    expect(createRepetitionGuard().check('answer', text)?.period).toBe(OBSERVED.length);
  });

  it('两个通道各算各的：正文的重复不会借思考的长度凑数', () => {
    const guard = createRepetitionGuard();
    const half = OBSERVED.repeat(Math.ceil(REPETITION_MIN_SPAN / OBSERVED.length / 2));
    expect(guard.check('reasoning', half)).toBeUndefined();
    expect(guard.check('answer', half)).toBeUndefined();
  });

  it('按步长抽查：增长不到一个步长不重算，跨过步长才算', () => {
    const guard = createRepetitionGuard();
    const loop = OBSERVED.repeat(Math.ceil((REPETITION_MIN_SPAN * 2) / OBSERVED.length));
    const early = loop.slice(0, REPETITION_CHECK_STRIDE - 1);
    expect(guard.check('reasoning', early)).toBeUndefined();
    expect(guard.check('reasoning', loop)?.period).toBe(OBSERVED.length);
  });
});
