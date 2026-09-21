/**
 * **没设头像时那张脸上的字**（`topos-agent-identity` D5）。
 *
 * 这一份单独存在，是因为跨包那两条对拍（`@topos/plugin-team` 的
 * `agent-face-identity.test.tsx`、`@topos/app` 的 `summon-letter-face.test.tsx`）
 * 断的是「两处取出来的是同一个字」——它们**读的是同一个函数**，因此把算法本身改坏
 * 时两边仍旧一致、两条仍旧全绿。算法的契约只能在这一层钉。
 *
 * 钉的是两条**有区分力**的规矩，不是某个字面量：
 *
 *  1. 拉丁取两个。取一个的话 `Claude` 与 `Codex` 在同一列里都是 `C`，那一格于是
 *     只剩底色在区分两位——`rules/ux-design-principles.md` §2.2 点名的形态。
 *  2. 其余取一个。中文取两个在 24–28px 的槽里挤成一团。
 */
import { describe, expect, it } from 'vitest';

import { initialsFallback, initialsOf } from '@/shared/ui/AgentAvatar.js';

describe('兜底脸上的字', () => {
  it('拉丁名取前两个字母并大写——一个字母分不开两位同首字母的 Agent', () => {
    expect(initialsOf('Claude Code')).toBe('CL');
    expect(initialsOf('Codex')).toBe('CO');
    expect(initialsOf('Claude Code')).not.toBe(initialsOf('Codex'));
  });

  /**
   * **先把字母与数字连成一串，再取前两个**，隔开它们的符号与空格不占位。
   *
   * 不是"每个词取一个"：`gpt 4` 取出来是 `GP` 而不是 `G4`。写清楚是因为两种读法
   * 都说得通，而将来谁按后一种改了，屏幕上只是所有带空格的名字换了个字，
   * 没有任何一处会报错。
   */
  it('字母与数字先连成一串，符号与空格不占位', () => {
    expect(initialsOf('a-b-c')).toBe('AB');
    expect(initialsOf('gpt 4')).toBe('GP');
    expect(initialsOf('u-2')).toBe('U2');
  });

  it('拉丁字母不够两个时退到整串的首字', () => {
    expect(initialsOf('后端架构师')).toBe('后');
    expect(initialsOf('评审员')).toBe('评');
    expect(initialsOf('X 光')).toBe('X');
  });

  /**
   * **一个字都取不出时回 `undefined`，不是空串。**
   *
   * `AgentAvatar` 那一格是 `props.fallback ?? <AgentIcon …>`——空串不是 nullish，
   * 会原样占住那一格，屏幕上是一块什么都没有的色块；而那一种与"这个包没有头像"
   * 在屏幕上完全同形。
   */
  it('取不出字时让那一格退回图标', () => {
    expect(initialsFallback('')).toBeUndefined();
    expect(initialsFallback(undefined)).toBeUndefined();
    expect(initialsFallback('后端架构师')).toBe('后');
  });
});
