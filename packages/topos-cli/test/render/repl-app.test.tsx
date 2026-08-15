/**
 * 持续会话界面的真渲染（tasks 3.1 / 3.3 / 3.4 / 4.5）。
 *
 * 这里只测**真渲染才验得出来的事**，其余归约层的断言在 `session-model.test.ts`：
 *
 *  1. **跨轮次的渲染开销**：三百轮之后，静态区里的每一项仍然只被渲染过一次。
 *     计数靠替身组件（`vi.mock`）——若旧项被重渲染，计数会随轮数平方增长，
 *     而"每项一次"这件事在字节流上是看不出来的（测试宿主不是 TTY，
 *     ink 每帧都把累积输出整个写一遍，见 `app.test.tsx` 的说明）。
 *  2. **模型正在吐字时输入框仍可编辑**：流式事件不断到达的同时敲字，
 *     已键入的内容一个都不许丢。
 *  3. **展开/折叠不改变任何界面之外的东西**：状态对象一字不变。
 */
import { describe, expect, it, vi } from 'vitest';
import { render } from 'ink-testing-library';

import { WORKING_WORDS } from '@/render/status-bar.js';
import type { ReplEvent } from '@/render/session-model.js';
import type { BannerFacts, StatusFacts } from '@/render/status-bar.js';

/** 冻结的轮次行：**用它来数"某一项被渲染了几次"**。 */
const turnRenders: string[] = [];

vi.mock('@/render/turn.js', async (importOriginal) => {
  const actual = (await importOriginal()) as typeof import('@/render/turn.js');
  return {
    ...actual,
    FrozenTurnRow: (props: Parameters<typeof actual.FrozenTurnRow>[0]) => {
      turnRenders.push(`${props.turn.role}:${props.turn.text}`);
      return actual.FrozenTurnRow(props);
    },
  };
});

const { ReplApp } = await import('@/render/repl-app.js');

const BANNER: BannerFacts = {
  productName: 'Topos',
  version: '0.0.0-test',
  sessionId: 'sess-x',
  cwd: '~/work',
  modelName: 'model-x',
};

const STATUS: Omit<StatusFacts, 'usage' | 'writes'> = {
  modelName: 'model-x',
  workspaceId: 'ws-x',
  branch: 'feature-branch',
  cwd: '~/work',
  settings: { scope: 'cache-excluded', window: undefined },
};

function manualSource(): {
  subscribe(listener: (event: ReplEvent) => void): () => void;
  push(event: ReplEvent): void;
} {
  const listeners = new Set<(event: ReplEvent) => void>();
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    push(event) {
      listeners.forEach((listener) => listener(event));
    },
  };
}

async function settle(ms = 80): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * 等到条件成立为止，**而不是睡固定一段时间再读**。
 *
 * 为什么非改不可：ink 的一帧要等 React 提交 + 写回 stdout，这段延迟随机器负载
 * 变化。空闲时它 0~1ms 就落定，全量并行跑（多 worker 抢 CPU、还有 spawn 子进程的
 * 集成用例）时实测要再多等 48~54ms——于是 `settle(80)` 那 80ms 被调度延迟吃光，
 * 读到的是**更新前那一帧**。现象是断言拿到空数组 / -1，看上去像"根本没渲染"，
 * 而单跑必绿。固定 sleep 在这里不是"够不够长"的问题：**没有任何常数是够长的**，
 * 因为它赌的是绝对时间，而要等的是一个事件。
 *
 * 超时后抛出时**带上最后一帧**：真出问题时要看得见界面长什么样，而不是只知道
 * 某个数组是空的。
 */
async function until(
  ui: Harness,
  predicate: (frame: string) => boolean,
  label: string,
  timeoutMs = 5_000,
): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const frame = ui.frame();
    if (predicate(frame)) {
      return frame;
    }
    if (Date.now() > deadline) {
      throw new Error(`等「${label}」超过 ${timeoutMs}ms 仍未成立。最后一帧：\n${frame}`);
    }
    await settle(5);
  }
}

/**
 * 等一个**不再成立**的条件（某段文字消失）。
 *
 * 这类等待有个特有的失效方式：条件在起点就已经成立，于是它一轮都没等就返回，
 * 断言变成空转。本文件里用到它的三处都不会——起点那一帧上那段文字**都还在**
 * （工作词在轮次收尾前在、通知在新一轮开始前在、展开的输出在再按一次前在），
 * 所以"消失"是一次真的状态变化。新增用例若不满足这条，请改用 `until` 等一个
 * 正面的标志，再断言负面性质。
 */
async function untilGone(ui: Harness, needle: string, timeoutMs = 5_000): Promise<string> {
  return until(ui, (frame) => !frame.includes(needle), `${needle} 消失`, timeoutMs);
}

/** 等一个与帧无关的条件（例如提交回调已被调用）。 */
async function untilTrue(check: () => boolean, label: string, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) {
      throw new Error(`等「${label}」超过 ${timeoutMs}ms 仍未成立。`);
    }
    await settle(5);
  }
}

const SUMMARY = {
  inputTokens: 7,
  outputTokens: 3,
  cacheReadTokens: 11,
  cacheWriteTokens: 0,
  turns: 1,
  wallMs: 5,
};

interface Harness {
  readonly push: (event: ReplEvent) => void;
  readonly frame: () => string;
  readonly type: (text: string) => void;
  readonly submitted: string[];
  readonly interrupts: number[];
  readonly unmount: () => void;
}

function mount(options: { readonly intervalMs?: number } = {}): Harness {
  const source = manualSource();
  const submitted: string[] = [];
  const interrupts: number[] = [];
  const view = render(
    <ReplApp
      source={source}
      banner={BANNER}
      status={STATUS}
      ascii={true}
      intervalMs={options.intervalMs ?? 5}
      onSubmit={(text) => submitted.push(text)}
      onInterrupt={() => interrupts.push(Date.now())}
    />,
  );
  return {
    push: source.push,
    frame: () => view.lastFrame() ?? '',
    type: (text) => view.stdin.write(text),
    submitted,
    interrupts,
    unmount: view.unmount,
  };
}

describe('跨轮次的渲染开销（tasks 3.4）', () => {
  it('三百轮之后，每一条已冻结的轮次行都只被渲染过一次', async () => {
    turnRenders.length = 0;
    const ui = mount({ intervalMs: 1 });
    const rounds = 300;

    for (let index = 1; index <= rounds; index += 1) {
      ui.push({ kind: 'turn-started', prompt: `第 ${index} 句` });
      ui.push({
        kind: 'run-finished',
        outcome: 'ok',
        summary: SUMMARY,
        detail: undefined,
        code: undefined,
      });
      ui.push({ kind: 'turn-ended' });
    }
    await untilTrue(() => turnRenders.length >= rounds * 2, `${rounds * 2} 项已渲染`, 20_000);

    // 每轮两项（那句话 + 收尾）。旧项若被重渲染，这个数会随轮数平方增长。
    // 上面只等到"够了"，这里仍断言"不多不少"——重渲染会让它超出。
    expect(turnRenders).toHaveLength(rounds * 2);
    expect(new Set(turnRenders.filter((each) => each.startsWith('prompt:'))).size).toBe(rounds);
    ui.unmount();
  }, 30_000);

  it('三百轮之后界面仍然画得出来，且横幅只出现一次', async () => {
    const ui = mount({ intervalMs: 1 });
    for (let index = 1; index <= 300; index += 1) {
      ui.push({ kind: 'turn-started', prompt: `第 ${index} 句` });
      ui.push({ kind: 'turn-ended' });
    }
    const frame = await until(ui, (each) => each.includes('第 300 句'), '第 300 轮落帧', 20_000);
    expect(frame.split(BANNER.sessionId).length - 1).toBe(1);
    ui.unmount();
  }, 30_000);
});

describe('模型正在输出时输入框仍可编辑（tasks 3.1）', () => {
  it('流式文本不断到达，已键入的内容一个字都没丢', async () => {
    const ui = mount();

    ui.type('先打半句');
    for (let index = 0; index < 20; index += 1) {
      ui.push({ kind: 'text', channel: 'answer', segmentId: 'm', text: `增量${index} ` });
    }
    await until(ui, (frame) => frame.includes('增量19'), '最后一段增量落帧');
    ui.type('后半句');

    expect(await until(ui, (frame) => frame.includes('先打半句后半句'), '整句落帧')).toContain(
      '先打半句后半句',
    );
    ui.unmount();
  });

  it('一轮跑起来（活跃区在动）时敲下回车，提交的是完整的那句话', async () => {
    const ui = mount();

    ui.push({ kind: 'turn-started', prompt: '上一句' });
    ui.type('这一句');
    ui.push({ kind: 'text', channel: 'answer', segmentId: 'm', text: '模型在说话' });
    await until(
      ui,
      (frame) => frame.includes('模型在说话') && frame.includes('这一句'),
      '草稿与流式都落帧',
    );
    ui.type('\r');
    await untilTrue(() => ui.submitted.length > 0, '提交已发生');

    expect(ui.submitted).toEqual(['这一句']);
    ui.unmount();
  });

  it('粘贴进来的多行不当成回车——ink 6 没有 usePaste，靠长度分辨', async () => {
    const ui = mount();

    ui.type('第一行\n第二行');
    // 先等到两行都落帧——**证明这次输入确实被处理过了**，再断言它没被当成回车。
    // 直接断言"没提交"是空转：还没处理时它也成立。
    const frame = await until(
      ui,
      (each) => each.includes('第一行') && each.includes('第二行'),
      '两行都落帧',
    );

    expect(ui.submitted).toEqual([]);
    expect(frame).toContain('第一行');
    expect(frame).toContain('第二行');
    ui.unmount();
  });

  it('提交之后草稿清空——下一句不会带上一句的尾巴', async () => {
    const ui = mount();

    ui.type('一');
    ui.type('\r');
    await untilTrue(() => ui.submitted.length > 0, '提交已发生');
    ui.type('二');
    const frame = await until(ui, (each) => each.includes('二'), '新草稿落帧');

    expect(ui.submitted).toEqual(['一']);
    expect(frame).not.toContain('一二');
    ui.unmount();
  });
});

describe('运行中的指示与状态栏', () => {
  it('一轮在跑时有运行指示（动态词 + 耗时），收尾之后它整个消失（tasks 3.2d）', async () => {
    const ui = mount();

    ui.push({ kind: 'turn-started', prompt: '干活' });
    const running = await until(
      ui,
      (frame) => WORKING_WORDS.some((word) => frame.includes(word)),
      '运行指示出现',
    );
    ui.push({ kind: 'turn-ended' });
    const stopped = await until(
      ui,
      (frame) => WORKING_WORDS.every((word) => !frame.includes(word)),
      '运行指示消失',
    );

    const shown = WORKING_WORDS.filter((word) => running.includes(word));
    // 在跑：恰好一个动态词 + 一个耗时读数。
    expect(shown).toHaveLength(1);
    expect(running).toMatch(/\d+s/u);
    // 收尾：一个词都不剩。此前那条断言写成"不多于"，等于什么都没验。
    expect(WORKING_WORDS.filter((word) => stopped.includes(word))).toEqual([]);
    ui.unmount();
  });

  it('状态栏报累计用量与写入次数；工作区路径与分支不再钉在底栏', async () => {
    const ui = mount();

    ui.push({ kind: 'turn-started', prompt: '干活' });
    ui.push({
      kind: 'tool-started',
      callId: 'c',
      name: 'write-file',
      category: 'write',
      detail: undefined,
    });
    ui.push({
      kind: 'tool-finished',
      callId: 'c',
      name: 'write-file',
      category: 'write',
      outcome: 'ok',
      durationMs: 1,
      detail: undefined,
    });
    ui.push({
      kind: 'run-finished',
      outcome: 'ok',
      summary: SUMMARY,
      detail: undefined,
      code: undefined,
    });
    ui.push({ kind: 'turn-ended' });

    const frame = await until(ui, (each) => each.includes('18 token'), '用量落帧');
    // 口径是 cache-excluded：入 7 + 缓存读 11 = 18。
    expect(frame).toContain('18 token');
    expect(frame).toContain('写入 1 次');
    expect(frame).not.toContain('feature-branch');
    expect(frame).not.toContain('ws-x');
    ui.unmount();
  });
});

/**
 * 五个带自上而下：横幅 / 对话区 / 瞬时区 / 输入框 / 状态栏（tasks 3.2a–3.2d）。
 *
 * 这里验的是**位置**与**归属**，而不是画得好不好看：一条通知糊进对话流，
 * 与它排在瞬时区里，在字节流上的区别就是行号——所以断言就是行号。
 */
describe('界面分区（tasks 3.2c）', () => {
  const FILL_NOTICE: ReplEvent = {
    kind: 'note',
    level: 'warn',
    text: '端点没有回传用量里的 cacheWriteTokens，本次按 0 记账。',
    code: 'USAGE_FILLED',
  };

  /** 某段文字落在第几行。找不到给 -1。 */
  function lineOf(frame: string, needle: string): number {
    return frame.split('\n').findIndex((line) => line.includes(needle));
  }

  it('通知排在对话区之下、输入框之上——**后到的对话内容也压不到它上面去**', async () => {
    const ui = mount();

    ui.push({ kind: 'turn-started', prompt: '问一句' });
    // 通知先到，对话内容后到：它若在对话流里，后面这两条就会排到它下面。
    ui.push(FILL_NOTICE);
    ui.push({ kind: 'text', channel: 'answer', segmentId: 'm', text: '模型答的这一句' });
    ui.push({ kind: 'text-end', channel: 'answer', segmentId: 'm' });
    ui.push({
      kind: 'tool-started',
      callId: 'c',
      name: 'read-file',
      category: 'read',
      detail: undefined,
    });
    ui.push({
      kind: 'tool-finished',
      callId: 'c',
      name: 'read-file',
      category: 'read',
      outcome: 'ok',
      durationMs: 2,
      detail: undefined,
    });
    const frame = await until(
      ui,
      (each) =>
        each.includes('模型答的这一句') &&
        each.includes('read-file') &&
        each.includes('cacheWriteTokens') &&
        each.includes('说点什么'),
      '四个分区的标志都落帧',
    );
    const answer = lineOf(frame, '模型答的这一句');
    const tool = lineOf(frame, 'read-file');
    const notice = lineOf(frame, 'cacheWriteTokens');
    const input = lineOf(frame, '说点什么');

    expect(answer).toBeGreaterThanOrEqual(0);
    expect(tool).toBeGreaterThanOrEqual(0);
    // 瞬时区在对话区**整体**之下：晚到的对话内容一样排在它上面。
    expect(notice).toBeGreaterThan(answer);
    expect(notice).toBeGreaterThan(tool);
    expect(input).toBeGreaterThan(notice);
    ui.unmount();
  });

  it('通知不进对话流：新一轮开始它就消失，而那一轮的问答还在', async () => {
    const ui = mount();

    ui.push({ kind: 'turn-started', prompt: '第一句' });
    ui.push(FILL_NOTICE);
    ui.push({ kind: 'turn-ended' });
    const during = await until(ui, (frame) => frame.includes('cacheWriteTokens'), '通知落帧');
    ui.push({ kind: 'turn-started', prompt: '第二句' });
    await untilGone(ui, 'cacheWriteTokens');

    expect(during).toContain('cacheWriteTokens');
    // 对话内容留着（静态区），通知走了（瞬时区）——两者的归属在这一对断言里分开。
    expect(ui.frame()).toContain('第一句');
    expect(ui.frame()).not.toContain('cacheWriteTokens');
    ui.unmount();
  });

  it('同一条通知只出现一次：端点每轮都发，屏幕上只有一处', async () => {
    const ui = mount();

    for (let index = 1; index <= 3; index += 1) {
      ui.push({ kind: 'turn-started', prompt: `第 ${index} 句` });
      ui.push(FILL_NOTICE);
      ui.push({ kind: 'turn-ended' });
    }
    // 等第三轮落帧再看——**否则"没有重复"在什么都还没渲染时也成立**。
    const frame = await until(ui, (each) => each.includes('第 3 句'), '第三轮落帧');

    // 三轮各发一次，屏幕上一次都不该重复；第一轮那次也已经随第二轮开始清掉了。
    expect(frame.split('cacheWriteTokens').length - 1).toBe(0);
    ui.unmount();
  });

  it('八行的长通知压成一行，不把回答淹掉', async () => {
    const ui = mount();
    const long = `${'很长的一段说明。'.repeat(20)}`;

    ui.push({ kind: 'turn-started', prompt: '问一句' });
    ui.push({ kind: 'note', level: 'warn', text: long, code: 'USAGE_FILLED' });
    const frame = await until(ui, (each) => each.includes('很长的一段说明'), '长通知落帧');
    const notice = frame.split('\n').filter((line) => line.includes('很长的一段说明'));
    expect(notice).toHaveLength(1);
    ui.unmount();
  });

  it('命令回执与通知不是一回事：回执留在对话区，翻得回去', async () => {
    const ui = mount();

    ui.push({ kind: 'receipt', level: 'info', text: '已归档会话 sess-x' });
    ui.push({ kind: 'turn-started', prompt: '下一句' });

    // 等的是**新一轮**落帧：回执要跨过一轮的开始仍然在，才叫"翻得回去"。
    const frame = await until(ui, (each) => each.includes('下一句'), '新一轮落帧');
    expect(frame).toContain('已归档会话 sess-x');
    ui.unmount();
  });
});

describe('用户输入与助手回复在视觉上可分（tasks 3.2b）', () => {
  /** 方框的四角与横竖线（圆角、直角、ASCII 的 classic 三套都算上）。 */
  const BORDER = /[─│┌┐└┘╭╮╰╯+|]/u;

  it('用户那一行不加方框——长路径与中英混排都撑不破它', async () => {
    const ui = mount();
    const long =
      '/Users/someone/Documents/topos/packages/topos-cli/src/render/status-bar.tsx 这句中英混排很长';

    ui.push({ kind: 'turn-started', prompt: long });

    const lines = (
      await until(
        ui,
        (frame) => frame.includes('status-bar.tsx') || frame.includes('中英混排'),
        '长路径那一行落帧',
      )
    ).split('\n');
    const rows = lines.filter(
      (line) => line.includes('status-bar.tsx') || line.includes('中英混排'),
    );
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(BORDER.test(row)).toBe(false);
    }
    ui.unmount();
  });

  it('用户那一行与助手那一行的引导符不同——两者不会被读成同一段', async () => {
    const ui = mount();

    ui.push({ kind: 'turn-started', prompt: '我问的' });
    ui.push({ kind: 'text', channel: 'answer', segmentId: 'm', text: '它答的' });
    ui.push({ kind: 'text-end', channel: 'answer', segmentId: 'm' });

    const lines = (
      await until(ui, (frame) => frame.includes('我问的') && frame.includes('它答的'), '两行都落帧')
    ).split('\n');
    const mine = (lines.find((line) => line.includes('我问的')) ?? '').trimStart();
    const theirs = (lines.find((line) => line.includes('它答的')) ?? '').trimStart();

    // 两边都**带前缀**：正文不许顶在行首，否则那一行只剩内容本身，来源无从判断。
    expect(mine.startsWith('我问的')).toBe(false);
    expect(theirs.startsWith('它答的')).toBe(false);
    // 且两个前缀不是同一个符号——"分属两侧"这件事不靠颜色也读得出来。
    expect(mine.slice(0, 1)).not.toBe(theirs.slice(0, 1));
    ui.unmount();
  });
});

describe('折叠是界面状态（tasks 4.5）', () => {
  /** 造一条吐了很多行的工具调用。 */
  function noisyTool(): readonly ReplEvent[] {
    return [
      { kind: 'tool-started', callId: 'noisy', name: 'bash', category: 'exec', detail: undefined },
      {
        kind: 'tool-progress',
        callId: 'noisy',
        text: `${Array.from({ length: 40 }, (_, i) => `输出行 ${i}`).join('\n')}\n`,
      },
      {
        kind: 'tool-finished',
        callId: 'noisy',
        name: 'bash',
        category: 'exec',
        outcome: 'ok',
        durationMs: 9,
        detail: undefined,
      },
    ];
  }

  it('成功工具默认不占输出摘要——对话区只留一行工具名', async () => {
    const ui = mount();

    for (const event of noisyTool()) {
      ui.push(event);
    }
    // 先等工具那一行落帧，再断言"没有铺开输出"——不然后两条在空帧上也成立。
    const frame = await until(ui, (each) => each.includes('bash'), '工具行落帧');
    expect(frame).toContain('bash');
    expect(frame).not.toContain('输出行 39');
    expect(frame).not.toContain('另隐藏');
    ui.unmount();
  });

  it('按下展开键之后才铺开，再按一次收起——两次之间界面回到原样', async () => {
    const ui = mount();

    for (const event of noisyTool()) {
      ui.push(event);
    }
    const collapsed = await until(ui, (frame) => frame.includes('bash'), '工具行落帧');

    ui.type('\u000f'); // Ctrl+O
    const expanded = await until(ui, (frame) => frame.includes('输出行 35'), '展开后的输出落帧');

    ui.type('\u000f');
    const recollapsed = await untilGone(ui, '输出行 35');

    expect(expanded).toContain('输出行 35');
    expect(collapsed).not.toContain('输出行 35');
    expect(recollapsed).not.toContain('输出行 35');
    ui.unmount();
  });

  it('展开键不提交、不改草稿——它是看，不是说', async () => {
    const ui = mount();

    ui.type('打了一半');
    ui.type('\u000f');

    // 先等草稿落帧——**证明这两次按键都被处理过了**，再断言展开键没提交、没改草稿。
    const frame = await until(ui, (each) => each.includes('打了一半'), '草稿落帧');
    expect(ui.submitted).toEqual([]);
    expect(frame).toContain('打了一半');
    ui.unmount();
  });
});
