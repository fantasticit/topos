/**
 * **默认授权边界的那道闸。**
 *
 * 通过 @ 直接指派一位外部 Agent 时，运行时那一侧不给 `access`，三家适配器各自落到
 * 最宽档（`danger-full-access` / `bypassPermissions` / `yolo`）。界面这一侧必须说出
 * **同一档**——两个方向都是缺陷，而且都是安静的：
 *
 *  - 往窄里写：屏幕上写着"只读"，那个进程正在改用户的文件；
 *  - 往宽里写、或给默认塞进额外目录：直接放宽了默认授权。
 *
 * 这份用例把那两个常量逐字钉住。它看起来只是一条相等断言，但**它是这次界面重做
 * 唯一一条守住安全边界的东西**：重做改的是"怎么说、怎么让人改"，不是"默认给多少"。
 */
import { describe, expect, it } from 'vitest';

import {
  DIRECT_MENTION_GRANT,
  grantScopeDetail,
  grantScopeWord,
  pathTail,
  type ExternalGrantLevel,
} from '@/features/conversation/model/composer/external-grant.js';

describe('通过 @ 直接指派的默认授权边界', () => {
  it('档位是最宽的那一档——与运行时不给 access 时的实际行为同一档', () => {
    expect(DIRECT_MENTION_GRANT.level).toBe('full');
  });

  it('默认不额外放开任何目录', () => {
    expect(DIRECT_MENTION_GRANT.extraDirs).toEqual([]);
  });

  /**
   * 三档各自有自己的说法，且**互不相同**。
   *
   * 少了这一条，把三档全部映到同一句话仍然通过上面两条——而那时屏幕上再也分不出
   * 只读与完全放开，一个团队成员的边界在界面上就消失了。
   */
  it('三档在界面上说得出区别，没有两档共用同一句话', () => {
    const levels: readonly ExternalGrantLevel[] = ['read-only', 'workspace-write', 'full'];
    const words = levels.map((level) => grantScopeWord(level));
    const details = levels.map((level) => grantScopeDetail(level));

    expect(new Set(words).size).toBe(levels.length);
    expect(new Set(details).size).toBe(levels.length);
    expect(words.every((word) => word.trim() !== '')).toBe(true);
    expect(details.every((detail) => detail.trim() !== '')).toBe(true);
  });
});

describe('路径末端', () => {
  it('两种分隔符都认，末端就是那个名字', () => {
    expect(pathTail('/Users/topos/projects/custw')).toBe('custw');
    expect(pathTail('D:\\work\\custw\\')).toBe('custw');
  });

  it('空路径不编一个名字出来', () => {
    expect(pathTail('')).toBe('');
  });
});
