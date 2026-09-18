import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { parseCss, type CssDeclaration } from '../../css-cascade.js';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src');

function sheet(relative: string): readonly CssDeclaration[] {
  const text = readFileSync(path.join(SRC, relative), 'utf8').replace(/:global\(([^)]*)\)/gu, '$1');
  return parseCss(text).declarations;
}

/**
 * **「现在正在调」这个标记必须真的有人接。**
 *
 * `use-live-overlay.ts` 那一侧已经有用例守着标记的挂与撤，但它只说了一半：
 * 标记挂上了而样式表里没有任何一条规则读它，屏幕上就是**什么都没发生**，
 * 而两边的用例都绿着。那正是把一件事摊到两处的典型后果，所以这一条补在样式这一侧。
 *
 * 判据是「有没有人因为这个标记改变可见度」，**不判改成了多少**——淡到 0.15 还是
 * 0.2 是可以调的，「调参时让开」不是。
 */
describe('调壁纸叠加时设置浮层让开', () => {
  const rules = sheet('app/composition/app-settings.module.css').filter((one) =>
    one.selector.includes('data-overlay-tuning'),
  );

  it('样式表里真有人读这个标记', () => {
    expect(rules).not.toHaveLength(0);
  });

  it('读到之后改的是可见度', () => {
    expect(rules.every((one) => one.property === 'opacity')).toBe(true);
  });

  /*
   * 壳与遮罩要一起让：只淡壳、遮罩还压着，身后那一片仍旧是蒙的——而这三格改的
   * 正是身后那一片。
   */
  it('壳与遮罩都在让的名单里', () => {
    const targets = rules.map((one) => one.selector).join(' ');

    expect(targets).toContain('shell');
    expect(targets).toContain('ant-modal-mask');
  });

  /*
   * **让开是功能，动不动是修饰。** 过渡必须走 `--motion`：减少动态效果那一档下
   * 它是 0.01ms，于是退化成瞬间切换，而不是退化成「不让开」。写死一个毫秒数的话，
   * 那一档下这一下位移就成了一个撤不掉的动画。
   */
  it('过渡走全局那一格动效时长，减少动态效果时跟着退化', () => {
    const transitions = sheet('app/composition/app-settings.module.css').filter(
      (one) => one.property === 'transition' && one.selector.includes('shell'),
    );

    expect(transitions).not.toHaveLength(0);
    expect(transitions.some((one) => one.value.includes('var(--motion)'))).toBe(true);
  });
});
