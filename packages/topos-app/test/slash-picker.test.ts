/**
 * `/` 唤起清单：针从草稿抽出，技能 / 专家同一套过滤，键盘步进夹在两端。
 */
import { describe, expect, it } from 'vitest';

import {
  slashAtLineStart,
  slashNeedle,
  slashPicks,
  stepActive,
  revealDelta,
} from '@/slash-picker.js';
import { commandChoice } from '@/../test/fixtures/composer-commands.js';

describe('斜杠针', () => {
  it('针是词首那个 / 后面的一段，一见空白就收', () => {
    expect(slashNeedle('hello')).toBeUndefined();
    expect(slashNeedle('/')).toBe('');
    expect(slashNeedle('/re')).toBe('re');
    expect(slashNeedle('/research more')).toBeUndefined();
  });

  /**
   * **正文后面敲 `/` 同样要唤得起清单。**
   *
   * 实测的坏形态：输入框里已经有字（"adsds "），再敲 `/`，清单一动不动——判据是
   * `draft.startsWith('/')`，于是 `/` 只在整条草稿的开头才算数。而**同一个输入框里的
   * `@` 从来就支持词中触发**（`(?:^|\s)@$`），两个触发字符在同一格里行为不一样，
   * 用户只会以为技能与专家这条路坏了。
   */
  it('正文后面的 / 照样起针', () => {
    expect(slashNeedle('adsds /')).toBe('');
    expect(slashNeedle('adsds /re')).toBe('re');
    expect(slashNeedle('第一行\n/re')).toBe('re');
  });

  /**
   * **词中间的斜杠不算**：路径与网址里全是它，`a/b` 与 `http://x` 每敲一下都弹一次
   * 清单的话，这一格就没法用了。判据是 `/` 前面必须是行首或空白——与 `@` 那一档同一条。
   */
  it('贴着字的斜杠不起针：路径与网址不许弹清单', () => {
    expect(slashNeedle('src/main')).toBeUndefined();
    expect(slashNeedle('http://127.0.0.1')).toBeUndefined();
  });
});

/**
 * **命令只有在整条消息开头那一次才拦得下来。**
 *
 * `resolveSlash` 先 `trim()` 再要求整行以 `/` 开头，因此 `adsds /deploy` 是一句普通
 * 消息，会原样发给模型。清单里仍然列出命令的话，用户选中它 → `setText('/deploy ')`
 * 把整条草稿换掉——他前面写的字没了，而屏幕上没有一处说明为什么。
 */
describe('这一次的 / 在不在行首', () => {
  it('整条草稿就是一个 /xxx 时才算行首', () => {
    expect(slashAtLineStart('/')).toBe(true);
    expect(slashAtLineStart('/deploy')).toBe(true);
    expect(slashAtLineStart('adsds /deploy')).toBe(false);
    // 已经在写参数了：这时命令由提交那一下认，不再由清单认。
    expect(slashAtLineStart('/deploy prod')).toBe(false);
    expect(slashAtLineStart('hello')).toBe(false);
  });
});

describe('通用斜杠清单', () => {
  const extensions = [commandChoice('first', '甲', '调研'), commandChoice('second', '乙', '写稿')];
  it('保留插件贡献顺序且不凭空插入宿主命令', () => {
    const picks = slashPicks({ extensions, needle: '' });
    expect(picks.map((item) => [item.kind, item.id])).toEqual([
      ['extension', 'first'],
      ['extension', 'second'],
    ]);
    expect(picks.map((item) => item.extension)).toEqual(extensions);
  });
  it('插件展示信息透传，标识不随展示名改变', () => {
    expect(slashPicks({ extensions, needle: '' })[0]).toMatchObject({
      id: 'first',
      title: '甲',
      summary: '调研',
    });
  });
  it('展示名与摘要都可过滤，大小写不敏感', () => {
    expect(slashPicks({ extensions, needle: '写' }).map((item) => item.id)).toEqual(['second']);
    expect(
      slashPicks({ extensions: [commandChoice('a', 'Research')], needle: 'REs' }).map(
        (item) => item.id,
      ),
    ).toEqual(['a']);
  });
  it('空贡献不产生虚构的菜单项', () => {
    expect(slashPicks({ needle: '' })).toEqual([]);
  });
});

describe('键盘步进', () => {
  it('到头不再往外走', () => {
    expect(stepActive(0, 3, -1)).toBe(0);
    expect(stepActive(2, 3, 1)).toBe(2);
    expect(stepActive(1, 3, 1)).toBe(2);
    expect(stepActive(0, 0, 1)).toBe(0);
  });
});

describe('清单把高亮滚进视口', () => {
  it('高亮在视口下方就向下滚', () => {
    expect(revealDelta({ top: 0, bottom: 100 }, { top: 90, bottom: 130 })).toBe(30);
  });

  it('高亮在视口上方就向上滚', () => {
    expect(revealDelta({ top: 50, bottom: 150 }, { top: 10, bottom: 40 })).toBe(-40);
  });

  it('已经露着就不滚', () => {
    expect(revealDelta({ top: 0, bottom: 100 }, { top: 20, bottom: 50 })).toBe(0);
  });
});
