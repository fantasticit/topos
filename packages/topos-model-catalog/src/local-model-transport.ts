import {
  localClientError,
  objectOf,
  type JsonObject,
  type LocalClient,
  type RunLocalClient,
} from './local-model-process.js';

interface TextRequest {
  readonly model: string;
  readonly messages: readonly {
    readonly role: string;
    readonly content: readonly (
      | { readonly kind: 'text'; readonly text: string }
      | { readonly kind: 'blob' | 'tool_use' | 'tool_result' | 'reasoning' }
    )[];
  }[];
}

interface ListedEntry {
  readonly id: string;
  readonly displayName: string;
  readonly inputModalities: readonly ['text'];
}

interface Usage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
}

type TextChunk =
  | { readonly type: 'text_delta'; readonly text: string }
  | { readonly type: 'usage'; readonly usage: Usage }
  | { readonly type: 'stop'; readonly reason: 'end_turn' };

interface ClientContext {
  readonly signal?: AbortSignal | undefined;
  readonly attempt: number;
}

const CLAUDE_ARGS = [
  '--bare',
  '--safe-mode',
  '--print',
  '--verbose',
  '--input-format',
  'stream-json',
  '--output-format',
  'stream-json',
  '--tools',
  '',
  '--strict-mcp-config',
  '--no-session-persistence',
];
const CONVERSATION_INSTRUCTIONS =
  'Continue the conversation provided as a JSON array of messages. Follow system messages and answer the last user message with text only.';

const CODEX_ARGS = [
  'app-server',
  '--disable',
  'shell_tool',
  '--disable',
  'unified_exec',
  '--disable',
  'plugins',
  '--disable',
  'hooks',
  '--disable',
  'apps',
  '--disable',
  'multi_agent',
  '--disable',
  'multi_agent_v2',
  '--disable',
  'browser_use',
  '--disable',
  'computer_use',
  '--disable',
  'image_generation',
  '--disable',
  'view_image',
  '--disable',
  'request_permissions_tool',
  '-c',
  'web_search="disabled"',
  '-c',
  'project_doc_max_bytes=0',
];

function line(value: unknown): string {
  return `${JSON.stringify(value)}\n`;
}

function rpc(id: number, method: string, params: JsonObject): string {
  return line({ id, method, params });
}

const INITIALIZE = rpc(1, 'initialize', {
  clientInfo: { name: 'topos', version: '1' },
  capabilities: { experimentalApi: true },
});

function transcriptOf(request: TextRequest): string {
  return JSON.stringify(
    request.messages.flatMap(({ role, content }) => {
      const text = content
        .flatMap((block) => (block.kind === 'text' ? [block.text] : []))
        .join('\n');
      return text === '' ? [] : [{ role, text }];
    }),
  );
}

function modelEntries(raw: unknown, idKey: string, nameKey: string): ListedEntry[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw.flatMap((value: unknown) => {
    const item = objectOf(value);
    const id = item[idKey];
    const displayName = item[nameKey];
    return typeof id !== 'string' || id === ''
      ? []
      : [
          {
            id,
            displayName: typeof displayName === 'string' ? displayName : id,
            inputModalities: ['text'],
          },
        ];
  });
}

async function listClaude(run: RunLocalClient, signal?: AbortSignal): Promise<ListedEntry[]> {
  const input = line({
    type: 'control_request',
    request_id: 'models',
    request: { subtype: 'initialize' },
  });
  for await (const frame of run(CLAUDE_ARGS, input, signal, () => undefined)) {
    const response = objectOf(frame.response);
    if (frame.type === 'control_response' && response.request_id === 'models') {
      const entries = modelEntries(objectOf(response.response).models, 'value', 'displayName');
      if (entries.length > 0) {
        return entries;
      }
      break;
    }
  }
  throw localClientError('claude-code', 'failed');
}

async function listCodex(run: RunLocalClient, signal?: AbortSignal): Promise<ListedEntry[]> {
  const entries: ListedEntry[] = [];
  const followup = (frame: JsonObject) => {
    if (frame.id === 1 && frame.error === undefined) {
      return (
        line({ method: 'initialized' }) + rpc(2, 'model/list', { limit: 100, includeHidden: false })
      );
    }
    const cursor = objectOf(frame.result).nextCursor;
    if (frame.id === 2 && typeof cursor === 'string' && cursor !== '') {
      return rpc(2, 'model/list', { limit: 100, includeHidden: false, cursor });
    }
    return undefined;
  };
  for await (const frame of run(CODEX_ARGS, INITIALIZE, signal, followup)) {
    if (frame.error !== undefined) {
      throw localClientError('codex', 'failed');
    }
    if (frame.id === 2) {
      const result = objectOf(frame.result);
      entries.push(...modelEntries(result.data, 'model', 'displayName'));
      if (!result.nextCursor && entries.length > 0) {
        return entries;
      }
    }
  }
  throw localClientError('codex', 'failed');
}

function requestError(client: LocalClient, frame: JsonObject): never {
  const details = JSON.stringify(frame).toLowerCase();
  if (/unauthorized|not logged in|not authenticated|authentication|api key|401/.test(details)) {
    throw localClientError(client, 'auth');
  }
  throw localClientError(client, 'failed');
}

async function* streamClaude(
  run: RunLocalClient,
  request: TextRequest,
  signal?: AbortSignal,
): AsyncIterable<TextChunk> {
  const model = request.model;
  const args = [
    ...CLAUDE_ARGS,
    '--include-partial-messages',
    '--system-prompt',
    CONVERSATION_INSTRUCTIONS,
    '--model',
    model,
  ];
  const input = line({ type: 'user', message: { role: 'user', content: transcriptOf(request) } });
  let streamed = false;
  for await (const frame of run(args, input, signal)) {
    const event = objectOf(frame.event);
    const delta = objectOf(event.delta);
    if (
      frame.type === 'stream_event' &&
      delta.type === 'text_delta' &&
      typeof delta.text === 'string'
    ) {
      streamed = true;
      yield { type: 'text_delta', text: delta.text };
    }
    if (frame.type === 'result') {
      if (frame.is_error === true || frame.subtype !== 'success') {
        requestError('claude-code', frame);
      }
      if (!streamed && typeof frame.result === 'string' && frame.result !== '') {
        yield { type: 'text_delta', text: frame.result };
      }
      const usage = objectOf(frame.usage);
      yield {
        type: 'usage',
        usage: {
          inputTokens: count(usage.input_tokens),
          outputTokens: count(usage.output_tokens),
          cacheReadTokens: count(usage.cache_read_input_tokens ?? 0),
          cacheWriteTokens: count(usage.cache_creation_input_tokens ?? 0),
        },
      };
      yield { type: 'stop', reason: 'end_turn' };
      return;
    }
  }
  throw localClientError('claude-code', 'failed');
}

function codexThreadConfig(frame: JsonObject): JsonObject {
  const config = objectOf(objectOf(frame.result).config);
  if (objectOf(frame.result).config === undefined) {
    throw localClientError('codex', 'failed');
  }
  const mcpServers = Object.keys(objectOf(config.mcp_servers));
  if (mcpServers.some((name) => !/^[a-zA-Z0-9_-]+$/.test(name))) {
    throw localClientError('codex', 'failed');
  }
  return Object.fromEntries(mcpServers.map((name) => [`mcp_servers.${name}.enabled`, false]));
}

function codexFollowup(request: TextRequest) {
  return (frame: JsonObject): string | undefined => {
    if (frame.error !== undefined) {
      return undefined;
    }
    if (frame.id === 1) {
      return line({ method: 'initialized' }) + rpc(2, 'account/read', { refreshToken: false });
    }
    if (frame.id === 2 && objectOf(frame.result).account !== null) {
      return rpc(5, 'config/read', { includeLayers: false });
    }
    if (frame.id === 5) {
      return rpc(3, 'thread/start', {
        model: request.model,
        allowProviderModelFallback: false,
        ephemeral: true,
        approvalPolicy: 'never',
        sandbox: 'read-only',
        environments: [],
        baseInstructions: CONVERSATION_INSTRUCTIONS,
        config: codexThreadConfig(frame),
      });
    }
    if (frame.id === 3) {
      return rpc(4, 'turn/start', {
        threadId: objectOf(objectOf(frame.result).thread).id,
        input: [{ type: 'text', text: transcriptOf(request), text_elements: [] }],
        environments: [],
      });
    }
    return undefined;
  };
}

async function* streamCodex(
  run: RunLocalClient,
  request: TextRequest,
  signal?: AbortSignal,
): AsyncIterable<TextChunk> {
  let usage: Usage | undefined;
  for await (const frame of run(CODEX_ARGS, INITIALIZE, signal, codexFollowup(request))) {
    if (frame.id === 2 && objectOf(frame.result).account === null) {
      throw localClientError('codex', 'auth');
    }
    if (frame.error !== undefined || (frame.id !== undefined && typeof frame.method === 'string')) {
      requestError('codex', frame);
    }
    const params = objectOf(frame.params);
    if (frame.method === 'item/agentMessage/delta' && typeof params.delta === 'string') {
      yield { type: 'text_delta', text: params.delta };
    }
    if (frame.method === 'thread/tokenUsage/updated') {
      const totals = objectOf(objectOf(params.tokenUsage).total);
      const cacheReadTokens = count(totals.cachedInputTokens);
      const cacheWriteTokens = count(totals.cacheWriteInputTokens ?? 0);
      usage = {
        inputTokens: count(count(totals.inputTokens) - cacheReadTokens - cacheWriteTokens),
        outputTokens: count(totals.outputTokens),
        cacheReadTokens,
        cacheWriteTokens,
      };
    }
    if (frame.method === 'turn/completed') {
      if (objectOf(params.turn).status !== 'completed' || usage === undefined) {
        requestError('codex', frame);
      }
      yield { type: 'usage', usage };
      yield { type: 'stop', reason: 'end_turn' };
      return;
    }
  }
  throw localClientError('codex', 'failed');
}

function count(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new TypeError('本机客户端返回的用量不完整，请更新客户端后重试。');
  }
  return value;
}

export function createLocalModelTransport(client: LocalClient, run: RunLocalClient) {
  const claude = client === 'claude-code';
  return {
    id: client,
    listModels: ({ signal }: ClientContext) =>
      (claude ? listClaude : listCodex)(
        run,
        signal === undefined
          ? AbortSignal.timeout(15_000)
          : AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
      ),
    stream: (request: TextRequest, { signal }: ClientContext) =>
      (claude ? streamClaude : streamCodex)(run, request, signal),
  };
}
