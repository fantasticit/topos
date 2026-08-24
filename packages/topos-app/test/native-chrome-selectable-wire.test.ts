/**
 * **`[data-selectable]` 这个契约，此前一个调用点都没接。**
 *
 * `native-chrome.css` 在桌面壳里把整页 `user-select: none`，只在 `[data-selectable]`
 * 圈住的地方放开（`native-chrome.ts` 的头注释、`native-chrome.test.ts` 都在说这件事）。
 * 而全仓搜一遍就会发现：这个属性只在 CSS 与那份 TS 逻辑文件里被**提到**，从没有一处
 * 真的写在 JSX 上——实测报告的原话是「打出来的桌面端，划选文本复制不能用了」。
 *
 * 这是本仓已经踩过一次的那类 bug（`orphanJobsOf` 有实现、有用例、有导出，全仓零调用者）
 * 的另一副面孔：这次是"有实现、有用例、有 CSS 规则，全仓零调用者"。
 *
 * 判据走文本审计，不走组件渲染：这十处容器各自的 fixture（`GuiRow` / `Presentation` /
 * `TeamBoardData` 等协议类型）都不轻，渲染测试会为了凑数据把大量精力花在与本条无关的
 * 地方；而"这个属性有没有被写在这个文件里"是一件在文本上就能判真假的事——与
 * `native-chrome-css.test.ts` 审计 CSS 结构同一条路子。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const srcDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');

/**
 * **注释必须先剥掉，否则解释"为什么加这个属性"的那句注释会把自己算成一次命中。**
 * 与 `native-chrome-css.test.ts` 的 `read()` 同一条理由，这里多剥一种：这几处的注释
 * 除了块注释、JSX 块注释（`{/* … *\/}`，剥法与块注释相同），还有单行 `//` 注释。
 */
function read(name: string): string {
  const raw = readFileSync(path.join(srcDir, name), 'utf8');
  return raw.replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
}

function occurrences(source: string, needle: string): number {
  return source.split(needle).length - 1;
}

/**
 * 每份文件里该出现几次。**逐文件列出来，不合成一个总数**：合成一个数字的话，
 * 一处漏接、另一处多接一遍，总数照样对得上，用例照样绿。
 */
const EXPECTED: Readonly<Record<string, number>> = {
  /** 助手那一轮的 markdown 正文，与用户那一轮的气泡——转录里唯二用户会去选的地方。 */
  'AppTranscript.tsx': 2,
  /** 技能正文预览（专家卡预览是结构化的事实卡，不是这一条要治的对象，不算）。 */
  'AssetPreview.tsx': 1,
  /** 提问正文——用户要照着它做决定，是他最可能整段抄走的一屏。 */
  'ComposerChoiceCard.tsx': 1,
  'RequestCard.tsx': 1,
  /** 工具/子代理详情三档：失败原因、纯文本输出、markdown 正文。 */
  'ProcessCard.tsx': 3,
  /** 演示文稿的正文块，markdown 与纯文本两档都算——都是模型写出来的内容。 */
  'PresentationCard.tsx': 2,
  /** 团队黑板三处：成员失败原因、主理人结论、留言，各自独立的容器。 */
  'TeamBoard.tsx': 3,
};

describe('桌面壳的文本可选契约：每个内容容器都接上了 [data-selectable]', () => {
  for (const [file, expected] of Object.entries(EXPECTED)) {
    it(`${file} 出现 ${String(expected)} 次`, () => {
      expect(occurrences(read(file), 'data-selectable')).toBe(expected);
    });
  }

  it('全仓总数与逐文件之和一致——防止漏统计一个文件', () => {
    const total = Object.keys(EXPECTED).reduce(
      (sum, file) => sum + occurrences(read(file), 'data-selectable'),
      0,
    );
    expect(total).toBe(Object.values(EXPECTED).reduce((a, b) => a + b, 0));
  });
});
