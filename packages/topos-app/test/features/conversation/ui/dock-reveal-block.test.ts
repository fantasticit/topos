/**
 * 活动面板定位到一张卡时，比视口高的卡要对齐顶部：居中会把开头滚到视口上方，
 * 用户既看不到这是谁，也够不到开头的操作。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import { navigateToDockTarget } from '@/features/conversation/ui/activity/dock-shell.js';

afterEach(() => {
  document.body.replaceChildren();
});

function mount(attribute: string, value: string, height: number) {
  const pane = document.createElement('div');
  pane.setAttribute('data-scroll-pane', 'true');
  Object.defineProperty(pane, 'clientHeight', { value: 800 });
  const target = document.createElement('div');
  target.setAttribute(attribute, value);
  target.getBoundingClientRect = () => ({ height }) as DOMRect;
  target.scrollIntoView = vi.fn();
  pane.append(target);
  document.body.append(pane);
  return target;
}

describe('定位到转录里的目标', () => {
  it.each([
    ['放得下的行', 'data-dock-target', 'row', 400, 'center'],
    ['高于窗口但放得下对话区的行', 'data-dock-target', 'row', 780, 'center'],
    ['比视口高的行', 'data-dock-target', 'row', 2400, 'start'],
    ['放得下的卡', 'data-dock-card-targets', '["row"]', 400, 'center'],
    ['高于窗口但放得下对话区的卡', 'data-dock-card-targets', '["row"]', 780, 'center'],
    ['比视口高的卡', 'data-dock-card-targets', '["row"]', 2400, 'start'],
  ])('%s', (_name, attribute, value, height, block) => {
    const target = mount(attribute, value, height);

    navigateToDockTarget('row');

    expect(target.scrollIntoView).toHaveBeenCalledWith({ block });
  });
});
