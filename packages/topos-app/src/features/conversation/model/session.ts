import { type RequestOutcomeEntry } from '@/features/conversation/model/requests/pending-request.js';
import type { SessionPhase } from '@/platform/host/contracts/client-envelope.js';
import { type PendingRequest } from '@/platform/host/contracts/pending-request.js';
import type { SummonRef } from '@topos/core/protocol';
import type { PluginSessionPresentation } from '@topos/plugin-contract';

export interface UiSession {
  readonly presentation?: PluginSessionPresentation;
  readonly sessionId: string;
  readonly workspaceId: string;
  readonly phase: SessionPhase;
  readonly statusRevision?: number | undefined;
  /** 这一轮在跑且收插话（U08），随每一条相位更新；缺席即不收。 */
  readonly steerable?: true | undefined;
  readonly failedUserFrameId?: string | undefined;
  readonly failedInputText?: string | undefined;
  readonly runOutcome?: 'failed' | 'stopped' | undefined;
  readonly pendingRequests: readonly PendingRequest[];
  /** 每一问的落点。**两种形态**：老的裸状态串与带答案值的对象，读时走归一。 */
  readonly requestOutcomes?: Readonly<Record<string, RequestOutcomeEntry>>;
  readonly preview?: string | undefined;
  /**
   * 这条任务是什么时候开的（epoch 毫秒）。**列表按它排**（`session-order.ts`）。
   *
   * 由后台服务带上来，界面不自己造：只有它知道盘上那条日志的第一份字节是什么时候
   * 写下的。缺席是正常形态（本地刚建、后台还没列回来，或后台版本较旧）。
   */
  readonly createdAt?: number;
  /**
   * 这条任务是什么时候开的那句话——**后台服务从会话日志里取的第一句用户消息**。
   *
   * 界面从前是给列表里每一条会话都 `attach`、再从转录里抠标题的，代价是开场把整个
   * 工作区的历史拉过来。订阅收窄到"用户打开的那一条"之后（`use-session-attach.ts`），
   * 这一位就是没打开的那些任务唯一的名字来源。
   *
   * 缺席是正常形态：一句话都没说过的会话没有标题，本地刚建的那条也还没列回来。
   */
  readonly title?: string;
  /** 这条任务实际召集的 Agent 或小队；由宿主会话清单提供。 */
  readonly summon?: SummonRef;
}
