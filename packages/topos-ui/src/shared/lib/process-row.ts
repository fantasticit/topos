/**
 * 过程卡读的那几格（工具调用、思考与各类派出去的执行者）。**结构对齐 App 转录行**，但不依赖它：
 * 转录（App）与插件自己的界面（例如插件卡片里的执行过程）画同一类过程用的是这同一张卡。
 */
export interface ProcessRowView {
  readonly id?: string | undefined;
  readonly kind: string;
  readonly frozen: boolean;
  readonly callId?: string | undefined;
  readonly name?: string | undefined;
  readonly expert?: string | undefined;
  readonly preview?: string | undefined;
  readonly previewOmitted?: number | undefined;
  readonly text?: string | undefined;
  readonly status?: string | undefined;
  readonly summary?: string | undefined;
  readonly argsText?: string | undefined;
  readonly argBytes?: number | undefined;
  readonly detailKind?: 'markdown' | 'plain' | undefined;
  readonly parentId?: string | undefined;
  readonly locator?: string | undefined;
  readonly focused?: boolean | undefined;
  readonly reason?: string | undefined;
  readonly uiPresentation?: unknown;
}
