/**
 * **画不出芯片的地方，引用要收成人话。**
 *
 * 提示气泡的标题、`aria-label`、窗口标题这些口子只吃字符串。直接摆原文的下场实测过：
 * 协作面的任务列表里一行写着 `@expert{local-clau…`——那是内部记法，而读屏软件会把那串
 * 花括号逐字符念出来。
 */
import { describe, expect, it } from 'vitest';

import { mentionPlainText } from '@/shared/lib/mention.js';

describe('引用的纯文本形态', () => {
  /** `agent` 与 `file` 两档带得动 `id|标签`，收出来的是标签。 */
  it('把引用收成标签本身，`@` 留着', () => {
    expect(mentionPlainText('@agent{local-claude-code|Claude Code} 你好')).toBe(
      '@Claude Code 你好',
    );
  });

  it('一句里有几处就收几处，之间的原文一个字不动', () => {
    expect(mentionPlainText('先让 @agent{a|甲} 看，再交给 @agent{b|乙} 复核')).toBe(
      '先让 @甲 看，再交给 @乙 复核',
    );
  });

  /*
   * `expert` 与 `skill` 两档**没有单独的标签**（`mentionFromBody`：那两档的标识就是它的
   * 名字）。收出来因此是标识本身——它至少是一个词，而不是一串花括号。
   */
  it('专家那一档收成它的标识', () => {
    expect(mentionPlainText('@expert{local-claude-code} 你好')).toBe('@local-claude-code 你好');
  });

  it('没有引用的那些逐字原样', () => {
    expect(mentionPlainText('拉取 nslide 最新代码')).toBe('拉取 nslide 最新代码');
  });

  /** 只有标识、没有标签时，落到标识——它总比一串花括号可读。 */
  it('省略标签的写法落到标识', () => {
    expect(mentionPlainText('@agent{local-codex}')).toBe('@local-codex');
  });
});
