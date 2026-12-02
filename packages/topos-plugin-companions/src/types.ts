import type {
  PluginControlContext,
  PlatformInputAttachment,
  PlatformInputUsage,
} from '@topos/plugin-node-api';

export const COMPANIONS_PLUGIN_ID = '@topos/plugin-companions';
export interface DefinitionSnapshot {
  schemaVersion: 1;
  definitionId: string;
  hash: string;
  persona: { name: string; description: string; body: string; tools: string[]; source: string };
}
export type CompanionStatus =
  'provisioning' | 'needs-attention' | 'active' | 'pausing' | 'paused' | 'archived' | 'deleted';
export interface Companion {
  /** 仅公开投影使用；不改写旧角色的持久资料。 */
  productIdentity?: boolean;
  /** 缺省跟随全局；空集合明确关闭全部工具，旧角色模板 tools 不作为偏好。 */
  toolNames?: string[];
  greeting?: string;
  avatar?: string;
  builtin?: boolean;
  id: string;
  name: string;
  revision: number;
  workspaceId: string;
  definition: DefinitionSnapshot;
  followed: boolean;
  canonicalSessionId: string;
  conversationId: string;
  status: CompanionStatus;
  modelProfileId?: string;
}
export interface Conversation {
  id: string;
  kind: 'main' | 'group' | 'direct' | 'thread';
  name: string;
  participantIds: string[];
  revision: number;
  status: 'active' | 'archived';
  rootMessageId?: string;
  parentConversationId?: string;
  sequence: number;
  readSequence: number;
  activity: number;
}
export interface Message {
  id: string;
  conversationId: string;
  sequence: number;
  senderId: string;
  text: string;
  createdAt: number;
  quote?: { id: string; excerpt: string };
  turnId?: string;
  attachments?: PlatformInputAttachment[];
  sourceRef?: string;
}
export type TurnStatus =
  | 'queued'
  | 'running'
  | 'needs-input'
  | 'needs-attention'
  | 'stopping'
  | 'completed'
  | 'no-output'
  | 'failed'
  | 'cancelled';
export interface TurnStep {
  companionId: string;
  sessionId: string;
  inputId: string;
  status: 'queued' | 'submitting' | 'running' | 'completed' | 'failed' | 'cancelled' | 'uncertain';
}
export interface Turn {
  usage?: PlatformInputUsage;
  startedAt?: number;
  settledAt?: number;
  id: string;
  conversationId: string;
  messageId: string;
  status: TurnStatus;
  steps: TurnStep[];
  next: number;
  problem?: string;
}
export interface SessionLink {
  conversationId: string;
  companionId: string;
  sessionId: string;
}
export interface State {
  primaryCompanionId?: string | undefined;
  schemaVersion: 1;
  activitySequence: number;
  companions: Companion[];
  conversations: Conversation[];
  messages: Message[];
  links: SessionLink[];
  turns: Turn[];
  reactions: { messageId: string; reaction: string }[];
  requests: Record<string, { digest: string; result: unknown }>;
}
export interface DocumentStore {
  read(key: string): Promise<string | null>;
  write(key: string, text: string): Promise<void>;
}
export interface CompanionStore {
  read(): Promise<State>;
  update<T>(change: (state: State) => T | Promise<T>): Promise<T>;
}
export interface CompanionContext {
  context: PluginControlContext;
  store: CompanionStore;
  workspaceId: string;
  userId: string;
}

export interface HandoffRequest {
  requestId: string;
  companionId: string;
  conversationId: string;
  text: string;
  sourceRef?: string;
  attachmentRefs?: string[];
  confirmTransfer?: boolean;
}
export interface HandoffReceipt {
  handoffId: string;
  receiptId: string;
  conversationId: string;
  inputId?: string;
  status: TurnStatus;
  problem?: string;
  messages: Message[];
}
