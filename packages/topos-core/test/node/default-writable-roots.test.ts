/**
 * **缺省可写集合的那条平台例外。**
 *
 * 两个宿主必须读同一个答案：各写一份的分叉形态是"命令行里装得上依赖、客户端里
 * 装不上"，而两边的代码都看不出哪儿错了。
 */
import { describe, expect, it } from 'vitest';

import { defaultWritableRootsFor } from '@/node/writable-roots.js';

const HOME = '/Users/someone';

describe('缺省可写集合', () => {
  it('POSIX 上放开整个用户主目录', () => {
    expect(defaultWritableRootsFor({ platform: 'darwin', homedir: HOME })).toEqual([HOME]);
    expect(defaultWritableRootsFor({ platform: 'linux', homedir: HOME })).toEqual([HOME]);
  });

  /**
   * **Windows 上如实返回空，而不是假装放开了。**
   *
   * 那个后端的受限令牌启动器命令行只接受一个工作区，表达不了第二个可写根，于是它对
   * 任何额外根都当场 `INVALID_WRITABLE_ROOT`（`windows-acl.ts` 写着为什么静默丢掉
   * 更坏）。在那儿传主目录不是"放宽失败"，是**把命令工具整个打死**——沙箱 confine
   * 抛错，`Bash` 一条都跑不了。
   */
  it('Windows 上一条都不给——那个后端表达不了，给了会把命令工具整个打死', () => {
    expect(defaultWritableRootsFor({ platform: 'win32', homedir: 'C:\\Users\\someone' })).toEqual(
      [],
    );
  });
});
