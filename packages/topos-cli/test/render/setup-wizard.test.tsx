/**
 * 向导界面（`render/setup-wizard.tsx`）。
 *
 * 断言落在**行为**上：敲进去的字有没有原样交上去、密钥有没有被画到屏幕上、
 * 走过的格子还在不在。措辞与颜色一律不断言（`topos/no-presentation-assertion`
 * 机检着这条），它们改一次就得改一次用例，而那样的用例只会拖着人不敢改文案。
 *
 * 密钥那两条是**安全条款**，不是外观偏好：终端有回滚缓冲区，画上去的东西
 * 会一直躺在那儿，而向导恰恰是密钥唯一一次被逐字敲进来的场合。
 */
import { render } from 'ink-testing-library';
import { describe, expect, it } from 'vitest';

import { SetupWizard, filledLine, maskSecret } from '@/render/setup-wizard.js';
import type { WizardField } from '@/render/setup-wizard.js';

const FIELDS: readonly WizardField[] = [
  { key: 'userId', label: '用户名', hint: '你是谁' },
  { key: 'apiKey', label: '密钥', hint: '一把密钥', secret: true },
];

const SECRET = 'sk-must-not-be-drawn';

function mount(overrides: Partial<Parameters<typeof SetupWizard>[0]> = {}) {
  const submitted: string[] = [];
  const view = render(
    <SetupWizard
      fields={FIELDS}
      defaults={{ userId: '默认名' }}
      index={0}
      values={{}}
      ascii={true}
      onSubmit={(text) => submitted.push(text)}
      {...overrides}
    />,
  );
  return { view, submitted };
}

/** 敲一串字符，再敲回车。**一次一个字符**——那正是真键盘的形态。 */
function typeAndEnter(view: ReturnType<typeof render>, text: string): void {
  for (const char of text) {
    view.stdin.write(char);
  }
  view.stdin.write('\r');
}

/**
 * 等到某一帧满足条件为止。
 *
 * 按键是同步喂进去的，而 React 把这次更新排在一个宏任务上——直接读
 * `lastFrame()` 读到的是敲字之前那一帧。这里**让出宏任务并轮询条件**，
 * 而不是睡一个固定毫秒数：后者要么白等，要么在慢机器上偶发地红。
 */
async function frameWith(
  view: ReturnType<typeof render>,
  predicate: (frame: string) => boolean,
  tries = 50,
): Promise<string> {
  for (let attempt = 0; attempt < tries; attempt += 1) {
    const frame = view.lastFrame() ?? '';
    if (predicate(frame)) {
      return frame;
    }
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
  }
  return view.lastFrame() ?? '';
}

describe('向导把敲进去的东西原样交上去', () => {
  it('打完一串再回车，交上去的就是那一串', () => {
    const { view, submitted } = mount();

    typeAndEnter(view, 'abc');

    expect(submitted).toEqual(['abc']);
  });

  it('直接回车交空串——由上层判定"空串即接受默认值"', () => {
    const { view, submitted } = mount();

    view.stdin.write('\r');

    expect(submitted).toEqual(['']);
  });

  it('提交之后草稿清空：下一格不该带着上一格的字', () => {
    const { view, submitted } = mount();

    typeAndEnter(view, 'ab');
    typeAndEnter(view, 'cd');

    expect(submitted).toEqual(['ab', 'cd']);
  });

  it('交出按键时不再收字', () => {
    const { view, submitted } = mount({ active: false });

    typeAndEnter(view, 'abc');

    expect(submitted).toEqual([]);
  });
});

describe('密钥不出现在屏幕上', () => {
  it('正在输入的密钥被掩码，原文一个字节都不画', async () => {
    const { view } = mount({ index: 1 });
    const mask = '*'.repeat(SECRET.length);

    for (const char of SECRET) {
      view.stdin.write(char);
    }

    const frame = await frameWith(view, (each) => each.includes(mask));
    // 长度仍然看得见：一个字都不显示的输入框会让人以为键盘没在响应。
    expect(frame).toContain(mask);
    expect(frame).not.toContain(SECRET);
  });

  it('已经填过的密钥同样掩码——它会一直留在滚动缓冲区里', () => {
    const { view } = mount({ index: 1, values: { userId: 'u' } });
    const withSecret = render(
      <SetupWizard
        fields={FIELDS}
        defaults={{}}
        index={2}
        values={{ userId: 'u', apiKey: SECRET }}
        ascii={true}
        onSubmit={() => undefined}
      />,
    );

    expect(withSecret.lastFrame() ?? '').not.toContain(SECRET);
    view.unmount();
    withSecret.unmount();
  });

  it('预填提示里的密钥也不画原文', () => {
    const { view } = mount({ index: 1, defaults: { apiKey: SECRET } });

    expect(view.lastFrame() ?? '').not.toContain(SECRET);
  });
});

describe('走过的格子留在屏幕上', () => {
  it('填过的值仍然看得见——"我刚才填了什么"是向导一半的价值', () => {
    const { view } = mount({ index: 1, values: { userId: '小明' } });

    expect(view.lastFrame() ?? '').toContain('小明');
  });
});

describe('两个纯函数', () => {
  it('掩码保长度、不留原文，空串仍是空串', () => {
    expect(maskSecret('abcd', true)).toBe('****');
    expect(maskSecret('', true)).toBe('');
  });

  it('没填的格子显示成一句明话，而不是一片空白', () => {
    const line = filledLine({ key: 'k', label: '标签', hint: '' }, '', true);

    expect(line).not.toBe('标签：');
  });
});
