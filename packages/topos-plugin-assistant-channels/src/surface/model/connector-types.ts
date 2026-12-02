/** 连接器控制面返回给浏览器的展示契约；不引用任何具体插件的运行时类型。 */
export interface ConnectorDefinition {
  id: string;
  name: string;
  description: string;
  auth: 'qr' | 'credentials';
  icon?: string;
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
    media?: {
      inbound: readonly ('image' | 'audio' | 'video' | 'file')[];
      outbound: readonly ('image' | 'audio' | 'video' | 'file')[];
    };
  };
}

export interface Connection {
  targetSessionId?: string;
  assistantId?: string;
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

export interface Binding {
  id: string;
  connectionId: string;
  workspaceId: string;
  sessionId: string;
  conversation: string;
  sender: string;
  group: boolean;
}

export interface Delivery {
  id: string;
  connectionId: string;
  bindingId: string;
  text: string;
  attachments?: readonly {
    locator: string;
    mediaType: string;
    bytes?: number;
    name?: string;
  }[];
  parts: string[];
  acceptedParts: number;
  attempts: number;
  nextAttemptAt: number;
  state:
    | 'pending'
    | 'sending'
    | 'accepted'
    | 'uncertain'
    | 'failed'
    | 'waiting-user'
    | 'cancelled'
    | 'paused';
  createdAt: number;
}

export type ConnectorDraft = Omit<Connection, 'id' | 'provider' | 'revision' | 'health'>;

export interface ConnectorListing {
  catalog: ConnectorDefinition[];
  connections: Connection[];
  bindings: Binding[];
  deliveries: Omit<Delivery, 'parts'>[];
  workspaces: { id: string; name: string }[];
}
