// @vitest-environment jsdom
/**
 * **工作项标题里的引用不许以内部文法示人**（自 App `mention-chip-leak.test.tsx` 迁入：工作项芯片随
 * 团队活动分区住进本插件，硬切 C6-7）。
 *
 * 芯片出现在名册、依赖图与详情三处，那一屏要凑齐一整套团队数据才画得出来——组件级这一条更直接。
 * 判据落在结果上：看得见的字与只吃字符串的那几个属性里都不许出现 `@expert{` 记号。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { TeamTaskChip } from '@/surface-activity/TeamTaskChip.js';

afterEach(cleanup);

const TITLE = '@expert{writer} 做个上海城市历史和旅游的 ppt';
const SPOKEN_ATTRIBUTES = ['title', 'aria-label', 'alt', 'placeholder'] as const;

function everythingIn(root: ParentNode): string {
  const parts: string[] = [root.textContent ?? ''];
  for (const node of root.querySelectorAll('*')) {
    for (const name of SPOKEN_ATTRIBUTES) {
      const value = node.getAttribute(name);
      if (value !== null) {
        parts.push(value);
      }
    }
  }
  return parts.join('\n');
}

describe('工作项芯片上的引用', () => {
  it('不出现内部文法，短号与标题都在', () => {
    const { container } = render(
      <TeamTaskChip code="t1" title={TITLE} tone="blue" phase="active" layout="block" />,
    );

    expect(container.textContent ?? '').toContain('t1');
    expect(container.textContent ?? '').toContain('做个上海城市历史和旅游的 ppt');
    expect(everythingIn(document.body)).not.toContain('@expert{');
  });
});
