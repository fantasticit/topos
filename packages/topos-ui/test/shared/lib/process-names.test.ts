/**
 * 措辞表的**结构**，不是它写了什么。
 *
 * 断言落在「每一档都有、认不出的原样返回、不从原型链上捡东西」这三件事上——这三件
 * 一漏，屏幕上就会出现一个英文枚举或者一行 `function toString() { [native code] }`，
 * 而「把某个词从『已收走』改成『已停止』」这种正常的措辞改进不该让任何一条用例变红
 * （`topos/no-presentation-assertion` 的理由原话）。
 */
import { describe, expect, it } from 'vitest';

import {
  BACKGROUND_STATUS_LABELS,
  backgroundStatusLabelOf,
  defaultOpenOf,
} from '@/shared/lib/process-names.js';

/** 注册表给得出的全集（`@topos/core` 的 `BackgroundStatus`）。少一档就是屏幕上一个英文词。 */
const REGISTRY_STATUSES = ['running', 'exited', 'killed', 'failed'] as const;

describe('后台进程状态的措辞', () => {
  it('注册表给得出的每一档都有自己的词，一个都不漏', () => {
    const missing = REGISTRY_STATUSES.filter(
      (status) => !Object.hasOwn(BACKGROUND_STATUS_LABELS, status),
    );

    expect(missing).toEqual([]);
  });

  it('四档互不相同——两档共用一个词，用户就分不出停掉的和自己退的', () => {
    const words = REGISTRY_STATUSES.map((status) => backgroundStatusLabelOf(status));

    expect(new Set(words).size).toBe(REGISTRY_STATUSES.length);
  });

  it('认不出的原样返回：将来长出新状态时，一个陌生的词好过一个被吞掉的状态', () => {
    expect(backgroundStatusLabelOf('paused')).toBe('paused');
  });

  it('不从原型链上捡东西——键来自协议，按定义是不透明字符串', () => {
    expect(backgroundStatusLabelOf('toString')).toBe('toString');
    expect(backgroundStatusLabelOf('constructor')).toBe('constructor');
  });
});

describe('过程卡的默认展开规则', () => {
  it('运行中的展开，所有终态都收起，失败原因不能覆盖终态', () => {
    expect(defaultOpenOf({ frozen: false, status: 'running' })).toBe(true);
    expect(defaultOpenOf({ frozen: true, status: 'completed' })).toBe(false);
    expect(defaultOpenOf({ frozen: true, status: 'failed', reason: '目标文件尚未读取' })).toBe(
      false,
    );
  });
});
