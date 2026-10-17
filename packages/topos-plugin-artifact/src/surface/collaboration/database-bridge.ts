interface BridgeClient {
  callControl(method: string, params?: Readonly<Record<string, unknown>>): Promise<unknown>;
}

interface BridgeOptions {
  readonly contentWindow: { postMessage(value: unknown, targetOrigin: string): void };
  readonly nonce: string;
  readonly pageId: string;
  readonly client: BridgeClient;
}

interface Request {
  readonly channel: 'topos-page-database';
  readonly nonce: string;
  readonly id: string;
  readonly method: string;
  readonly args: Record<string, unknown>;
}

const METHODS: Readonly<Record<string, string>> = {
  query: 'collab.table.query',
  getRecord: 'collab.table.get',
  getSchema: 'collab.table.schema',
  addRecord: 'collab.table.add',
  updateRecord: 'collab.table.update',
  deleteRecord: 'collab.table.delete',
};

function requestOf(value: unknown, nonce: string): Request | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined;
  }
  const row = value as Record<string, unknown>;
  if (
    row.channel !== 'topos-page-database' ||
    row.nonce !== nonce ||
    typeof row.id !== 'string' ||
    row.id.length === 0 ||
    row.id.length > 128 ||
    typeof row.method !== 'string' ||
    METHODS[row.method] === undefined ||
    typeof row.args !== 'object' ||
    row.args === null ||
    Array.isArray(row.args)
  ) {
    return undefined;
  }
  try {
    if (JSON.stringify(row).length > 64 * 1024) {
      return undefined;
    }
  } catch {
    return undefined;
  }
  return row as unknown as Request;
}

function allowedArgs(request: Request, pageId: string): Record<string, unknown> | undefined {
  const { tableId, recordId, properties, baseVersion, pageSize, startCursor } = request.args;
  if (typeof tableId !== 'string' || tableId.length === 0 || tableId.length > 128) {
    return undefined;
  }
  const args: Record<string, unknown> = { pageId, tableId };
  if (
    request.method === 'getRecord' ||
    request.method === 'updateRecord' ||
    request.method === 'deleteRecord'
  ) {
    if (typeof recordId !== 'string' || recordId.length === 0 || recordId.length > 128) {
      return undefined;
    }
    args.recordId = recordId;
  }
  if (request.method === 'query') {
    if (pageSize !== undefined) {
      args.pageSize = pageSize;
    }
    if (startCursor !== undefined) {
      args.startCursor = startCursor;
    }
  }
  if (request.method === 'addRecord' || request.method === 'updateRecord') {
    args.properties = properties;
  }
  if (request.method === 'updateRecord' || request.method === 'deleteRecord') {
    args.baseVersion = baseVersion;
  }
  return args;
}

export function createDatabaseMessageBridge(options: BridgeOptions) {
  const accepted: number[] = [];
  return async (event: MessageEvent): Promise<void> => {
    if (event.source !== options.contentWindow || event.origin !== 'null') {
      return;
    }
    const request = requestOf(event.data, options.nonce);
    if (request === undefined) {
      return;
    }
    const now = Date.now();
    while (accepted[0] !== undefined && now - accepted[0] > 1000) {
      accepted.shift();
    }
    if (accepted.length >= 30) {
      return;
    }
    const args = allowedArgs(request, options.pageId);
    if (args === undefined) {
      return;
    }
    accepted.push(now);
    try {
      const result = await options.client.callControl(METHODS[request.method]!, args);
      options.contentWindow.postMessage(
        { channel: 'topos-page-database', nonce: options.nonce, id: request.id, ok: true, result },
        '*',
      );
    } catch (error) {
      options.contentWindow.postMessage(
        {
          channel: 'topos-page-database',
          nonce: options.nonce,
          id: request.id,
          ok: false,
          error: error instanceof Error ? error.message : '数据表请求失败。',
        },
        '*',
      );
    }
  };
}
