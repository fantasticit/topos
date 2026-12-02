import type { InboundMessage } from './inbox.js';

export interface ConnectorDefinition {
  id: string;
  name: string;
  description: string;
  auth: 'qr' | 'credentials';
  /** 由提供方随插件交付，桌面端只将受支持的图片 data URI 用作装饰图标。 */
  icon?: string;
  /** 认证界面的字段与说明，新增渠道不需要修改桌面端组件。 */
  setup?: {
    title: string;
    instructions: string;
    credentialFields: readonly {
      key: string;
      label: string;
      secret: boolean;
      required: boolean;
      help?: string;
    }[];
    verificationCodeLabel?: string;
    senderMode: 'authenticated-account' | 'allowlist';
    requireAllowlist?: boolean;
  };
  capabilities: {
    receiveTasks: boolean;
    reply: boolean;
    sendProactive: 'supported' | 'conditional' | 'unsupported';
    groups: boolean;
    /** 提供方能从渠道收取、向渠道发送的附件类别。缺省表示仅文本。 */
    media?: {
      inbound: readonly ConnectorMediaKind[];
      outbound: readonly ConnectorMediaKind[];
    };
  };
}
export type ConnectorMediaKind = 'image' | 'audio' | 'video' | 'file';
export interface ConnectorAttachment {
  locator: string;
  mediaType: string;
  bytes?: number;
  name?: string;
}
export interface ConnectorMediaStore {
  put(content: Uint8Array): Promise<{ locator: string; bytes: number }>;
  get(locator: string): Promise<Uint8Array>;
}
export interface ConnectorDocumentStore {
  read(key: string): Promise<string | null>;
  write(key: string, value: string): Promise<void>;
}
export interface ConnectorAdapterContext {
  media: ConnectorMediaStore;
  /** 需要可靠收件队列的 provider 可使用；旧 provider 不依赖时可以忽略。 */
  documents?: ConnectorDocumentStore;
  /** provider 文档必须写入此命名空间之下，不得自行解释用户目录结构。 */
  documentNamespace?: string;
}
export interface Connection {
  requireAllowlist?: boolean;
  /** 宿主指定的共享任务会话；不指定时保持外部聊天隔离。 */
  targetSessionId?: string;
  /** 桌面助理归属；缺省为旧连接，宿主迁移时补齐。 */
  assistantId?: string;
  /** 宿主暂停此连接，不覆盖用户的接收与发送偏好。 */
  suspended?: boolean;
  account?: string;
  id: string;
  provider: string;
  name: string;
  revision: number;
  workspaceId: string;
  modelProfileId?: string;
  receive: boolean;
  receiveAfter?: number;
  send: boolean;
  allowedSenders: string[];
  allowedGroups: string[];
  sandboxMode: 'read-only' | 'workspace-write';
  health: 'ready' | 'offline' | 'auth-required' | 'configuration-required';
}
export type Credential = Record<string, string>;
export interface AuthState {
  id: string;
  provider: string;
  status:
    | 'waiting'
    | 'scanned'
    | 'confirmed'
    | 'expired'
    | 'cancelled'
    | 'failed'
    | 'verification-required';
  expiresAt: number;
  qr?: string;
  account?: string;
}
export interface AuthSession {
  state: AuthState;
  poll(
    signal: AbortSignal,
    code?: string,
  ): Promise<{ status: AuthState['status']; credential?: Credential; account?: string }>;
  close(): void;
}
export interface SendTarget {
  conversation: string;
  sender: string;
  group: boolean;
}
export interface ConnectorAdapter {
  definition: ConnectorDefinition;
  textLimit: number;
  authorize(id: string, credential: Credential, signal: AbortSignal): Promise<AuthSession>;
  receive(
    credential: Credential,
    cursor: string,
    signal: AbortSignal,
  ): Promise<{ messages: InboundMessage[]; cursor: string }>;
  send(
    credential: Credential,
    target: SendTarget,
    text: string,
    context: string | undefined,
    signal: AbortSignal,
    attachments?: readonly ConnectorAttachment[],
  ): Promise<void>;
  close?(credential: Credential): void;
}
export interface InboxItem {
  id: string;
  connectionId: string;
  message: InboundMessage;
  bindingId: string;
  /** 这条消息是新任务，还是对当前连接器提问的答复。缺省为 task，兼容已有存量。 */
  purpose?: 'task' | 'answer';
  /** purpose=answer 时固定它所回答的请求，迟到回复不得滑到后续问题。 */
  answerRequestId?: string;
  state: 'pending' | 'running' | 'completed' | 'failed';
}
export interface Binding extends SendTarget {
  id: string;
  connectionId: string;
  workspaceId: string;
  sessionId: string;
}
export type DeliveryState =
  | 'pending'
  | 'sending'
  | 'accepted'
  | 'uncertain'
  | 'failed'
  | 'waiting-user'
  | 'cancelled'
  | 'paused';
export interface Delivery {
  summary?: import('./summary-policy.js').SummaryMetadata;
  id: string;
  connectionId: string;
  bindingId: string;
  text: string;
  attachments?: readonly ConnectorAttachment[];
  parts: string[];
  acceptedParts: number;
  attempts: number;
  nextAttemptAt: number;
  state: DeliveryState;
  createdAt: number;
}
export interface ConnectorState {
  version: 1;
  connections: Connection[];
  bindings: Binding[];
  inbox: InboxItem[];
  deliveries: Delivery[];
  cursors: Record<string, string>;
}
export interface ConnectorStore {
  read(): Promise<ConnectorState>;
  update<T>(change: (state: ConnectorState) => T): Promise<T>;
  readSecret(key: string): Promise<Credential | undefined>;
  writeSecret(key: string, value: Credential | undefined, signal?: AbortSignal): Promise<void>;
}
export interface TaskDispatch {
  (
    connection: Connection,
    binding: Binding,
    item: InboxItem,
  ): Promise<
    string | { text: string; attachments?: readonly ConnectorAttachment[]; suppressReply?: boolean }
  >;
  /** 同一会话当前正等待连接器一侧回答的请求标识。 */
  pendingAnswerId?(connection: Connection, binding: Binding): string | undefined;
  /** 消费持久化的答复；返回 task 时交由正常收件队列执行新任务。 */
  answer?(connection: Connection, binding: Binding, item: InboxItem): Promise<void | 'task'>;
}
