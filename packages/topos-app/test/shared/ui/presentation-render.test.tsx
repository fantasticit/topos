import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { PresentationCard } from '@/features/conversation/ui/transcript/PresentationCard.js';
import { AGENT_ICON_KEYS, FALLBACK_ICON } from '@/shared/lib/agent-identity.js';
import { presentationOf, type Presentation } from '@/shared/lib/presentation.js';
import { AgentIcon } from '@/shared/ui/AgentIcon.js';

afterEach(cleanup);

function viewOf(raw: Record<string, unknown>): Presentation {
  const view = presentationOf(raw);
  if (view === undefined) {
    throw new Error('这份描述本该读得出来');
  }
  return view;
}

describe('通用渲染器', () => {
  /**
   * **给几条画几条。** 这是这条路存在的全部理由：一个 app 不认识的插件，它自己说得出
   * 的东西必须原样出现在屏幕上，而不是掉进兜底。判据落在数出来的节点数上——
   * 它不随文案改动而变，却会在"渲染器悄悄吞掉一类块"时当场红。
   */
  it('描述里有几个字段就画出几个字段', () => {
    const { container } = render(
      <PresentationCard
        view={viewOf({
          title: '重建索引',
          blocks: [
            {
              kind: 'fields',
              fields: [
                { key: '文件', value: 128 },
                { key: '耗时', value: '3.4s' },
                { key: '跳过', value: 4 },
              ],
            },
          ],
        })}
      />,
    );
    expect(container.querySelectorAll('[data-presentation-field]')).toHaveLength(3);
  });

  /** 四种块各画各的，谁都不许在渲染这一层被吞掉。 */
  it('四种块同时在场时一种都不少', () => {
    const { container } = render(
      <PresentationCard
        view={viewOf({
          title: '扫描',
          blocks: [
            { kind: 'text', text: '扫完了' },
            { kind: 'fields', fields: [{ key: '文件', value: 3 }] },
            { kind: 'chips', chips: ['Read', 'Grep'] },
            { kind: 'items', items: [{ label: '第一条' }, { label: '第二条' }] },
          ],
        })}
      />,
    );
    const kinds = [...container.querySelectorAll('[data-presentation-block]')].map((node) =>
      node.getAttribute('data-presentation-block'),
    );
    expect(kinds).toEqual(['text', 'fields', 'chips', 'items']);
    expect(container.querySelectorAll('[data-presentation-chip]')).toHaveLength(2);
    expect(container.querySelectorAll('[data-presentation-item]')).toHaveLength(2);
  });

  /**
   * **插件写错一个图标名，只该丢掉那一枚图标。** 此前 app 里的图标表是闭集，数据
   * 只能挑一个已存在的键——挑不中就是一次运行时崩溃。降级后落到哪一档必须看得见，
   * 否则"降级了"和"崩了"在用例里长得一样。
   */
  it('认不出的图标名降级成插件那一枚，卡片照画', () => {
    const { container } = render(
      <PresentationCard view={viewOf({ title: '重建索引', icon: 'not-an-icon' })} />,
    );
    const card = container.querySelector('[data-presentation-icon]');
    expect(card?.getAttribute('data-presentation-icon')).toBe(FALLBACK_ICON);
    expect(container.querySelectorAll('svg').length).toBeGreaterThan(0);
  });

  /**
   * 色调只出档位名，色值在 `tokens.css` 里按亮暗两套定义——这里断言的是**接上了没有**，
   * 不是它是什么颜色。
   */
  it('色调档位落在卡片上，认不出的走中性档', () => {
    const { container } = render(
      <PresentationCard view={viewOf({ title: '扫描', tone: 'chartreuse' })} />,
    );
    expect(container.querySelector('[data-row="view"]')?.getAttribute('data-tone')).toBe('slate');
  });

  it('调用方可让有正文的记录默认收起，用户操作后再显示普通正文', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <PresentationCard
        view={viewOf({
          title: '上下文记录',
          initiallyExpanded: false,
          blocks: [{ kind: 'text', text: '供用户阅读的正文', format: 'prose' }],
        })}
      />,
    );
    const toggle = container.querySelector<HTMLButtonElement>('[data-process-toggle]');

    expect(toggle?.getAttribute('aria-expanded')).toBe('false');
    expect(container.querySelectorAll('[data-presentation-block]')).toHaveLength(0);
    if (toggle === null) {
      throw new Error('有正文的记录必须提供折叠按钮');
    }
    await user.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(container.querySelectorAll('[data-process-detail="prose"]')).toHaveLength(1);
  });
});

describe('图标闭集', () => {
  /**
   * **名单与组件表不许漂移。**
   *
   * 校验外来图标名靠的是 `AGENT_ICON_KEYS` 这份运行时名单，而画出来靠的是
   * `AgentIcon.tsx` 里那张组件表。名单上有、表里没有的那一枚，会让一个**合法**的
   * 图标名在运行时炸掉——`Record<AgentIconKey, LucideIcon>` 在编译期咬着这件事，
   * 这条用例是它的运行时复核（工具名的三张表就是这么散掉的）。
   */
  it('名单上每一枚图标都画得出来', () => {
    const drawn = AGENT_ICON_KEYS.filter((key) => {
      const { container, unmount } = render(<AgentIcon icon={key} />);
      const ok = container.querySelector('svg') !== null;
      unmount();
      return ok;
    });
    expect(drawn).toHaveLength(AGENT_ICON_KEYS.length);
    expect(AGENT_ICON_KEYS).toContain(FALLBACK_ICON);
  });
});
