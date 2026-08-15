/**
 * 顶栏：**当前在哪、连没连上、用的哪个模型**。
 *
 * 此前主区从第一个像素就是内容，这三件事一个都答不上来：
 * 断线时唯一的迹象是一句飘在内容里的错误文本，而"这次用的是哪个模型"
 * 只能翻进设置浮层去看。
 *
 * 两条纪律：
 *
 *  1. **只放有真实数据的东西。** 参考实现顶栏右侧那排图标（搜索 / 分享 / 历史）
 *     在这里没有对应能力，放上去就是骗人的按钮。
 *  2. **断言落在结构与出处上**，不看措辞——文案改一次就得改一次用例。
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { AppTopbar } from '@/AppTopbar.js';

afterEach(cleanup);

const MODELS = [
  {
    id: 'm1',
    displayName: '本地端点',
    baseUrl: 'http://127.0.0.1:11434/v1',
    model: 'demo',
    apiKeySet: true,
  },
];

describe('顶栏说得出当前状态', () => {
  it('连上与没连上是两个可分辨的状态', () => {
    render(<AppTopbar route="transcript" connected={true} models={MODELS} currentModelId="m1" />);
    expect(screen.getByTestId('topbar').getAttribute('data-connected')).toBe('true');

    cleanup();
    render(<AppTopbar route="transcript" connected={false} models={MODELS} currentModelId="m1" />);
    expect(screen.getByTestId('topbar').getAttribute('data-connected')).toBe('false');
  });

  it('报得出当前用的是哪个模型档案', () => {
    render(<AppTopbar route="transcript" connected={true} models={MODELS} currentModelId="m1" />);

    expect(screen.getByTestId('topbar-model').getAttribute('data-model-id')).toBe('m1');
  });

  it('还没选模型时**不留一块空白**，而是明说没选', () => {
    render(<AppTopbar route="transcript" connected={true} models={[]} currentModelId={null} />);

    const model = screen.getByTestId('topbar-model');
    expect(model.getAttribute('data-model-id')).toBe('');
    expect(model.textContent?.trim()).not.toBe('');
  });

  it('每个视图都有自己的标题，不复用同一个词', () => {
    const titles = new Set<string>();
    for (const route of ['transcript', 'launchpad', 'library', 'connectors'] as const) {
      cleanup();
      render(<AppTopbar route={route} connected={true} models={MODELS} currentModelId="m1" />);
      titles.add(screen.getByTestId('topbar-title').textContent ?? '');
    }

    // 四个视图四个标题：复用同一个词等于这一栏没说出"你在哪"。
    expect(titles.size).toBe(4);
  });
});

describe('不放没有功能的按钮', () => {
  it('顶栏里一个 button 都没有——有能力再加，别先画一排死按钮', () => {
    render(<AppTopbar route="transcript" connected={true} models={MODELS} currentModelId="m1" />);

    expect(screen.getByTestId('topbar').querySelectorAll('button')).toHaveLength(0);
  });
});
