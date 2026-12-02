/** 游标由消费者在处理完一页后保存；日志序号不依赖墙钟排序。 */
export interface PlatformTerminalCursor {
  readonly version: 1;
  readonly workspaceId: string;
  readonly positions: Readonly<Record<string, number>>;
}

export interface PlatformRunTerminal {
  readonly workspaceId: string;
  readonly sessionId: string;
  readonly seq: number;
  readonly runId: string;
  readonly inputId?: string;
  readonly status: string;
  readonly settledAt?: number;
  readonly interruptedBy?: string;
}

export interface PlatformTerminalQuery {
  readonly workspaceId: string;
  readonly cursor?: PlatformTerminalCursor;
  readonly limit?: number;
  /** 首次启用时取得当前边界，不发送历史终态。 */
  readonly from?: 'start' | 'latest';
  readonly signal?: AbortSignal;
}

export interface PlatformTerminalPage {
  readonly terminals: readonly PlatformRunTerminal[];
  readonly cursor: PlatformTerminalCursor;
  readonly hasMore: boolean;
}

export interface PlatformTerminalAccess {
  /** 无可恢复日志的宿主可以缺席，消费者须明确降级。 */
  readTerminals?(query: PlatformTerminalQuery): Promise<PlatformTerminalPage>;
}
