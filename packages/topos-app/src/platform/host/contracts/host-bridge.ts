import type { AgentEnvelope } from './client-envelope.js';
import type { OpenPluginTopicRequest, PluginTopicSubscription } from '../plugin-topic-client.js';
export interface HostBridge {
  /** 回环 HTTP 面的公开来源；这里只含端口，不含任何控制面凭据。 */
  readonly previewOrigin?: string | undefined;
  call(method: string, params?: Record<string, unknown>): Promise<unknown>;
  attach(sessionId: string, fromSeq?: number): void;
  subscribe(listener: (envelope: AgentEnvelope) => void): () => void;
  openPluginTopic?(request: OpenPluginTopicRequest): Promise<PluginTopicSubscription>;
  close(): void;
  readonly closed: Promise<void>;
}
