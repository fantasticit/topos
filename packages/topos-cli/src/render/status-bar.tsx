/**
 * 状态栏与启动横幅（design D4、tasks 3.2）。
 *
 * 状态栏回答的是**四个随时可能变、而人又必须随时知道的事实**：这场对话读进去了
 * 多少上下文、动过多少次写入、在哪个工作区、代码在哪个分支上。它们放在屏幕底部
 * 而不是散在对话里，因为它们不是"发生过的事"，是"现在的状况"。
 *
 * 一条否定式纪律写在这里，且它比上面四条都硬：**窗口大小未配置时不显示任何百分比**
 * （见 `usage.ts`）。一个猜出来的比例会让人在还早的时候就开始压缩，
 * 或者在快撑爆时以为还很宽裕——错的比例比没有比例更容易误导决策。
 */
import { Box, Text } from 'ink';
import { useEffect, useState } from 'react';
import type { ReactElement } from 'react';

import { INPUT_GLYPHS, LAYOUT } from './theme.js';
import { contextUsage, formatContextUsage } from './usage.js';
import type { UsageSettings } from './usage.js';
import type { RunSummary } from './types.js';

export interface StatusFacts {
  readonly modelName: string;
  readonly workspaceId: string;
  /** git 分支。**不在仓库里就是缺省**，此时这一段整个不显示，而不是显示"未知"。 */
  readonly branch: string | undefined;
  /** 工作目录（或工作区文件根）。 */
  readonly cwd: string | undefined;
  readonly usage: RunSummary;
  readonly settings: UsageSettings;
  /** 写入类工具成功执行的次数。**不是文件数**，理由见 `session-model.ts`。 */
  readonly writes: number;
}

/**
 * 状态栏。一行：模型与用量 / 写入。
 *
 * 工作区 · 目录 · 分支不再钉在底栏——横幅启动时已给过目录，细节用 `/ws`。
 * 底栏多钉一行位置信息，和输入框抢视线，而且几乎不变，读起来像噪声。
 */
export function StatusBar({ facts }: { readonly facts: StatusFacts }): ReactElement {
  const usage = contextUsage(facts.usage, facts.settings);
  // 与输入框之间留空行：只靠输入框 marginBottom 时，ink 偶发把底栏 Text 贴上去。
  return (
    <Box marginTop={LAYOUT.inputMarginBottom}>
      <Text dimColor>
        [{facts.modelName === '' ? '（未配置模型）' : facts.modelName}] ·{' '}
        {formatContextUsage(usage)} · 写入 {facts.writes} 次
      </Text>
    </Box>
  );
}

/**
 * 运行指示上轮换的那几个词（tasks 3.2d）。
 *
 * **它们的作用是证明界面还活着。** 一次运行全程只有一个静止不动的"运行中"，
 * 与卡死在人眼里长得一模一样；而卡没卡死这件事，决定了他是继续等还是按下中断。
 * 词换了 = 帧在走 = 还活着，这是不需要任何解释就能读懂的信号。
 */
export const WORKING_WORDS = ['思考中', '推进中', '琢磨中', '收敛中', '打磨中'] as const;

/** 换一个词要多久。太快像抽搐，太慢又与静止无异。 */
export const WORD_ROTATE_MS = 5_000;

export function workingWord(elapsedMs: number): string {
  const index = Math.floor(Math.max(elapsedMs, 0) / WORD_ROTATE_MS) % WORKING_WORDS.length;
  return WORKING_WORDS[index] ?? WORKING_WORDS[0];
}

/**
 * 耗时读数。
 *
 * **只到秒**：毫秒在这里没有任何决策价值，而一个每 16 毫秒就变一次的数字
 * 会把眼睛钉在上面。超过一分钟改用分秒——`214s` 要人心算，`3m34s` 不用。
 */
export function formatElapsed(ms: number): string {
  const total = Math.max(Math.floor(ms / 1_000), 0);
  if (total < 60) {
    return `${total}s`;
  }
  return `${Math.floor(total / 60)}m${total % 60}s`;
}

export interface WorkingLineProps {
  readonly running: boolean;
  readonly ascii: boolean;
  /** 时钟。注入是为了让"读数真的在走"这件事测得出来，而不是靠等真实时间。 */
  readonly now?: (() => number) | undefined;
  readonly tickMs?: number | undefined;
}

/**
 * 运行中的指示：**动态词 + 耗时**，运行结束即整个消失。
 *
 * 计时状态留在**本组件内部**，这一点是结构性的：它每秒变一次，若挂在上层状态里，
 * 整棵树每秒重排一遍——而静态区那几千项恰恰是靠"上层状态不变"才不被碰的。
 */
export function WorkingLine(props: WorkingLineProps): ReactElement | null {
  const { running, tickMs, now } = props;
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    if (!running) {
      setElapsed(0);
      return undefined;
    }
    const clock = now ?? Date.now;
    const began = clock();
    setElapsed(0);
    const timer = setInterval(() => setElapsed(clock() - began), tickMs ?? 1_000);
    return () => clearInterval(timer);
  }, [running, tickMs, now]);

  if (!running) {
    return null;
  }
  const glyph = props.ascii ? INPUT_GLYPHS.working.ascii : INPUT_GLYPHS.working.glyph;
  return (
    <Text wrap="truncate" dimColor>
      <Text color="cyan">
        {glyph} {workingWord(elapsed)}… {formatElapsed(elapsed)}
      </Text>
      <Text> · Ctrl+C 中断本轮</Text>
    </Text>
  );
}

export interface BannerFacts {
  readonly productName: string;
  readonly version: string;
  readonly sessionId: string;
  readonly modelName: string;
  /** 工作目录。**缺省时那一行整个不出现**，而不是印一个 `undefined`。 */
  readonly cwd: string | undefined;
}

/**
 * 启动横幅：**三行紧凑块**（tasks 3.2a）。
 *
 * ```
 * Topos · 0.1.0
 * model-x · 会话 sess-x
 * ~/work
 * ```
 *
 * 分行不是排版偏好。此前这四样事实挤在一行里，八十列的终端上必然折行，而折行处
 * 落在哪儿由会话标识的长度决定——于是"模型"与"工作区"随机地被劈成两截，
 * 读的人得先把行拼回去才能找到自己要的那一项。分了行，每一行只答一个问题：
 * 这是什么程序、它在用哪个模型的哪场会话、它在哪个目录里干活。
 *
 * 它进**静态区**：横幅是一次性的，渲染一次之后永远不该再参与重绘。
 */
export function Banner({ facts }: { readonly facts: BannerFacts }): ReactElement {
  return (
    <Box flexDirection="column" marginBottom={1}>
      <Text wrap="truncate">
        <Text color="cyan" bold={true}>
          {facts.productName}
        </Text>
        <Text dimColor> · {facts.version}</Text>
      </Text>
      <Text dimColor wrap="truncate">
        {facts.modelName === '' ? '（未配置模型）' : facts.modelName} · 会话 {facts.sessionId}
      </Text>
      {facts.cwd === undefined || facts.cwd === '' ? null : (
        <Text dimColor wrap="truncate">
          {facts.cwd}
        </Text>
      )}
      <Text dimColor wrap="truncate">
        输入 / 看命令，/help 看全部；Ctrl+C 中断当前轮，连按两次退出。
      </Text>
    </Box>
  );
}
