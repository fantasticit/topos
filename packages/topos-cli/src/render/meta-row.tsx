/**
 * 次要行容器：思考摘要、运行结局、冻结 note 共用（render-hierarchy D4）。
 *
 * 抽出来不是为了少写两行 JSX，而是为了 **REPL 的 OutcomeLine 与 one-shot 的
 * RunFooter 不会各写各的缩进**——两边一旦漂移，观感分叉比漏一行更难发现。
 */
import { Box, Text } from 'ink';
import type { ReactElement, ReactNode } from 'react';

import { LAYOUT } from './theme.js';

export function MetaRow({ children }: { readonly children: ReactNode }): ReactElement {
  return (
    <Box marginLeft={LAYOUT.metaGutter}>
      <Text dimColor>{children}</Text>
    </Box>
  );
}

/** 主轴行（助手正文、工具）：符号仍在块内第一列，整块相对终端左缘缩进。 */
export function MainRow({ children }: { readonly children: ReactNode }): ReactElement {
  return <Box marginLeft={LAYOUT.gutter}>{children}</Box>;
}
