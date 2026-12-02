/**
 * 输入框用量入口的**判断那一半**：什么时候重算、手上的数怎么留、上报给平台什么。
 *
 * 它此前住在 App 里（`ContextUsagePopover` + `ComposerDock` 的重算信号）。搬进 owner 之后
 * 平台只消费插件上报的 `progress`（画圆环）、`progressTone`（状态）与 `label`（读屏名），以及浮层里
 * 那个 iframe；「上下文」「用量」这些词与它们的算法从此只在本包里。
 *
 * 不依赖 React，也不依赖浏览器：真实的界面（`composer.tsx`）只是把会话轮询、可见性与
 * 这里的状态接起来，判断本身在 node 里就能逐条测。
 */

export type UsagePartKind = 'system' | 'conversation' | 'tools' | 'injected';

export interface UsagePart {
  readonly kind: UsagePartKind;
  readonly estimatedTokens: number;
}

export interface Usage {
  readonly estimatedTokens: number;
  readonly limitTokens: number;
  readonly limitSource: 'configured' | 'assumed';
  readonly unsizedBlobs: number;
  readonly parts: readonly UsagePart[];
}

const PART_KINDS: readonly UsagePartKind[] = ['system', 'conversation', 'tools', 'injected'];

function recordOf(value: unknown): Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0;
}

function partOf(value: unknown): UsagePart | undefined {
  const row = recordOf(value);
  const kind = PART_KINDS.find((candidate) => candidate === row.kind);
  return kind === undefined ? undefined : { kind, estimatedTokens: count(row.estimatedTokens) };
}

/** 读回 `context.usage` 的结果。上限非正时按 1 处理，免得比例算出无穷。 */
export function usageOf(value: unknown): Usage {
  const row = recordOf(value);
  const limit = count(row.limitTokens);
  return {
    estimatedTokens: count(row.estimatedTokens),
    limitTokens: limit > 0 ? limit : 1,
    limitSource: row.limitSource === 'assumed' ? 'assumed' : 'configured',
    unsizedBlobs: count(row.unsizedBlobs),
    parts: (Array.isArray(row.parts) ? row.parts : [])
      .map(partOf)
      .filter((part): part is UsagePart => part !== undefined),
  };
}

export function usageRatio(usage: Usage): number {
  return Math.min(usage.estimatedTokens / usage.limitTokens, 1);
}

/** 给平台的上报：圆环的比例与触发钮的读屏名。还没有数时只报读屏名。 */
export function usageReport(usage: Usage | undefined): {
  readonly progress?: number;
  readonly progressTone?: 'neutral' | 'warning';
  readonly label: string;
} {
  if (usage === undefined) {
    return { label: '上下文用量待计算' };
  }
  const ratio = usageRatio(usage);
  return {
    progress: ratio,
    progressTone: ratio >= 0.8 ? 'warning' : 'neutral',
    label: `上下文用量 ${String(Math.round(ratio * 100))}%${ratio >= 0.8 ? '，占用较高，请查看明细' : ''}`,
  };
}

export interface ConversationFacts {
  readonly sessionId: string;
  readonly phase?: string | undefined;
}

export function conversationOf(value: unknown): ConversationFacts | undefined {
  const row = recordOf(value);
  return typeof row.sessionId === 'string' && row.sessionId !== ''
    ? {
        sessionId: row.sessionId,
        ...(typeof row.phase === 'string' ? { phase: row.phase } : {}),
      }
    : undefined;
}

/**
 * 「该重算了」的信号，**收窄到「忙 / 停」两态**。
 *
 * 相位有五档，而一轮里每遇到一次工具审批就是 `running ↔ needs-input` 一个来回两个沿：三十个
 * 需要审批的工具调用就是六十多次重算。那一问不便宜——服务端每次重读整份会话日志、重投影
 * 一遍，再逐条估算。收窄之后一轮固定两次：开跑一次、收场一次。
 */
export function revisionOf(phase: string | undefined): 'busy' | 'settled' {
  return phase === undefined || phase === 'idle' || phase === 'error' ? 'settled' : 'busy';
}

export interface UsageState {
  readonly usage?: Usage | undefined;
  readonly failed: boolean;
}

export interface UsageController {
  /** 会话事实（轮询得来）。换会话或「忙 / 停」翻转时重算一次。 */
  conversation(facts: ConversationFacts | undefined): void;
  /** 浮层可见性。**只认上升沿**：点开那一下重取，关上那一下不取。 */
  visible(visible: boolean): void;
  state(): UsageState;
}

export interface UsageControllerOptions {
  readonly workspaceId: () => string | undefined;
  readonly read: (params: { workspaceId: string; sessionId: string }) => Promise<unknown>;
  readonly onChange: (state: UsageState) => void;
}

/**
 * 重算的调度与结果的取舍。
 *
 * - **换会话才清空**，刷新不清：清空会让展开着的面板塌成一行「正在计算…」再撑回完整高度，
 *   那一下就是用户报过的抖动。
 * - **迟到的旧响应一律丢弃**：每次发问记一个序号，只认最后一问的回答——快速切会话时上一条
 *   会话的数不许冒充这一条的。
 * - **关着也要有数**：重算不看浮层开没开，否则触发钮上的圆环恒为 0。
 */
export function createUsageController(options: UsageControllerOptions): UsageController {
  let current: ConversationFacts | undefined;
  let revision: string | undefined;
  let shown = false;
  let request = 0;
  let state: UsageState = { failed: false };
  const publish = (next: UsageState) => {
    state = next;
    options.onChange(next);
  };
  const refresh = () => {
    const sessionId = current?.sessionId;
    const workspaceId = options.workspaceId();
    if (sessionId === undefined || workspaceId === undefined) {
      return;
    }
    const mine = ++request;
    void options.read({ workspaceId, sessionId }).then(
      (value) => {
        if (mine === request) {
          publish({ usage: usageOf(value), failed: false });
        }
      },
      () => {
        if (mine === request) {
          publish({ ...state, failed: true });
        }
      },
    );
  };
  return {
    conversation(facts) {
      const next =
        facts === undefined ? undefined : `${facts.sessionId}:${revisionOf(facts.phase)}`;
      if (facts?.sessionId !== current?.sessionId) {
        // 换会话：手上那份属于上一条，作废；在途的那一问也作废。
        request += 1;
        publish({ failed: false });
      }
      current = facts;
      if (next !== revision) {
        revision = next;
        refresh();
      }
    },
    visible(visible) {
      if (visible && !shown) {
        refresh();
      }
      shown = visible;
    },
    state: () => state,
  };
}
