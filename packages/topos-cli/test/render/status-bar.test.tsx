/**
 * 状态栏与横幅（tasks 3.2 / 3.5）。
 *
 * 状态栏上最要紧的一条是否定式的：**窗口未配置时界面上一个百分号都不许有**。
 * 用真渲染验它，而不是只验格式化函数——一个把百分比写死在组件里的实现，
 * 在格式化函数那一层是测不出来的。
 */
import { describe, expect, it } from 'vitest';
import { render } from 'ink-testing-library';

import {
  Banner,
  StatusBar,
  WORD_ROTATE_MS,
  WORKING_WORDS,
  WorkingLine,
  formatElapsed,
  workingWord,
} from '@/render/status-bar.js';
import type { StatusFacts } from '@/render/status-bar.js';

const USAGE = {
  inputTokens: 1_500,
  outputTokens: 200,
  cacheReadTokens: 20_000,
  cacheWriteTokens: 0,
  turns: 4,
  wallMs: 900,
  // 最近一次运行里单次请求最大装了多少——比例的分子是它，不是上面的累计。
  peakInputTokens: 1_000,
};

function facts(overrides: Partial<StatusFacts> = {}): StatusFacts {
  return {
    modelName: 'model-x',
    workspaceId: 'ws-x',
    branch: 'main',
    cwd: '~/code',
    usage: USAGE,
    writes: 3,
    settings: { scope: 'cache-included', window: undefined },
    ...overrides,
  };
}

function frameOf(node: Parameters<typeof render>[0]): string {
  const view = render(node);
  const frame = view.lastFrame() ?? '';
  view.unmount();
  return frame;
}

describe('上下文用量', () => {
  it('窗口未配置时只报绝对数值，界面上没有百分号', () => {
    const frame = frameOf(<StatusBar facts={facts()} />);

    expect(frame).toContain('1,500 token');
    expect(frame).not.toContain('%');
  });

  it('配了窗口才有比例，且分子分母都写出来', () => {
    const frame = frameOf(
      <StatusBar facts={facts({ settings: { scope: 'cache-included', window: 10_000 } })} />,
    );

    expect(frame).toContain('1,000/10,000');
    expect(frame).toContain('10.0%');
  });

  it('口径未声明时不给合计，只把两项摆出来', () => {
    const frame = frameOf(
      <StatusBar facts={facts({ settings: { scope: undefined, window: 10_000 } })} />,
    );

    expect(frame).toContain('20,000');
    expect(frame).not.toContain('%');
  });
});

describe('改动计数', () => {
  it('写入次数如实报；工作区/目录/分支不再钉在底栏', () => {
    const frame = frameOf(<StatusBar facts={facts()} />);

    expect(frame).toContain('写入 3 次');
    expect(frame).not.toContain('ws-x');
    expect(frame).not.toContain('~/code');
    expect(frame).not.toContain('main');
  });

  it('模型没配时说"未配置"，而不是留一个空位', () => {
    expect(frameOf(<StatusBar facts={facts({ modelName: '' })} />)).toContain('未配置');
  });
});

describe('运行中的指示（tasks 3.2d）', () => {
  it('在跑时给一个动态词加一个耗时读数，并告诉用户中断只掐这一轮', () => {
    const frame = frameOf(<WorkingLine running={true} ascii={true} />);

    expect(WORKING_WORDS.filter((word) => frame.includes(word))).toHaveLength(1);
    expect(frame).toMatch(/\d+s/u);
    expect(frame).toContain('Ctrl+C');
  });

  it('耗时真的在走：时钟往前拨，屏幕上的读数跟着变', async () => {
    let clock = 1_000_000;
    const view = render(<WorkingLine running={true} ascii={true} now={() => clock} tickMs={5} />);
    const first = view.lastFrame() ?? '';
    clock += 7_000;
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 40);
    });
    const later = view.lastFrame() ?? '';
    view.unmount();

    expect(first).toContain('0s');
    expect(later).toContain('7s');
  });

  it('动态词随耗时轮换——静默久了它得看得出在变，而不是像卡住', () => {
    const words = new Set([0, 6_000, 12_000, 18_000].map((ms) => workingWord(ms)));

    expect(words.size).toBeGreaterThan(1);
    // 轮换是循环的：绕一圈之后回到第一个，而不是越界成 undefined。
    expect(workingWord(WORKING_WORDS.length * WORD_ROTATE_MS)).toBe(workingWord(0));
  });

  it('跑过一分钟改用分秒——214s 要人心算，3m34s 不用', () => {
    expect(formatElapsed(59_900)).toBe('59s');
    expect(formatElapsed(214_000)).toBe('3m34s');
    // 负数（时钟被拨回去）不许渲染成 `-1s`：那是一个读者无法解释的数字。
    expect(formatElapsed(-5_000)).toBe('0s');
  });

  it('没在跑时它整个不存在——它说的是此刻，不是历史', () => {
    expect(frameOf(<WorkingLine running={false} ascii={true} />)).toBe('');
  });
});

describe('横幅（tasks 3.2a）', () => {
  /** 会话标识与工作目录都按**真实长度**取：短样本量不出"挤成一行会折行"这件事。 */
  const FACTS = {
    productName: 'Topos',
    version: '9.9.9',
    sessionId: 'sess-01J9ZQ8K7M4T2X6R0N5V3B1D8F',
    cwd: '/Users/someone/Documents/topos/packages/topos-cli',
    modelName: 'model-9',
  };

  it('产品名、版本与会话事实并进横幅，而不是当成对话内容', () => {
    const frame = frameOf(<Banner facts={FACTS} />);

    expect(frame).toContain('Topos');
    expect(frame).toContain('9.9.9');
    expect(frame).toContain(FACTS.sessionId);
    // 命令的发现性靠界面：横幅上就得写着怎么看命令。
    expect(frame).toContain('/help');
  });

  it('三样事实分行：产品名·版本 ／ 模型·会话 ／ 工作目录，不挤成一行长串', () => {
    const lines = frameOf(<Banner facts={FACTS} />)
      .split('\n')
      .filter((line) => line.trim() !== '');
    const at = (needle: string): number => lines.findIndex((line) => line.includes(needle));

    // 版本跟着产品名，模型跟着会话，工作目录自己一行——三行互不相同。
    expect(at('Topos')).toBe(at('9.9.9'));
    expect(at('model-9')).toBe(at(FACTS.sessionId));
    expect(new Set([at('Topos'), at(FACTS.sessionId), at(FACTS.cwd)]).size).toBe(3);
  });

  it('拿不到工作目录时那一行整个不出现，而不是印一个空位或 undefined', () => {
    const frame = frameOf(<Banner facts={{ ...FACTS, cwd: undefined }} />);

    expect(frame).not.toContain('undefined');
    expect(frame.split('\n').filter((line) => line.trim() !== '')).toHaveLength(3);
  });

  it('横幅上一行都不超过终端宽度——挤成一行再折行就读不出层次了', () => {
    const lines = frameOf(<Banner facts={FACTS} />).split('\n');

    // 渲染宽度 100（ink-testing-library 的默认）。任何一行贴到边就是挤过头了。
    for (const line of lines) {
      expect(line.length).toBeLessThan(100);
    }
  });
});
