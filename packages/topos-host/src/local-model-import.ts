import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { ModelExchange } from './model-exchange.js';
import { digest, modelError, record, safeEndpoint, text } from './model-management-values.js';

export interface LocalModelSourceContext {
  readonly home: string;
  readonly env: Readonly<Record<string, string | undefined>>;
}
type Preview = Awaited<ReturnType<ModelExchange['preview']>>;
export interface LocalModelSourceResult {
  readonly source: 'claude-code' | 'opencode' | 'codex';
  readonly status:
    | 'ready'
    | 'missing'
    | 'needs-input'
    | 'unsupported-protocol'
    | 'unsupported-format'
    | 'read-error'
    | 'invalid';
  readonly drafts: readonly Preview[];
  readonly configuration?: {
    readonly protocol: 'anthropic-messages';
    readonly endpoint: string | null;
    readonly models: readonly string[];
    readonly hasCredential: boolean;
  };
}

/** 只读指定配置根内的普通文件，拒绝父目录或文件经链接逃逸。 */
async function staticFile(root: string, name: string): Promise<string | null> {
  const file = join(root, name);
  try {
    const info = await lstat(file);
    const rootInfo = await lstat(root);
    const canonicalRoot = await realpath(root);
    const canonical = await realpath(file);
    const outside = relative(canonicalRoot, canonical);
    if (
      !info.isFile() ||
      info.isSymbolicLink() ||
      rootInfo.isSymbolicLink() ||
      outside.startsWith('..')
    ) {
      return modelError('MODEL_IMPORT_READ_FAILED', '本机配置路径不是允许读取的普通文件。');
    }
    const handle = await open(
      file,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    try {
      const stat = await handle.stat();
      if (
        !stat.isFile() ||
        stat.dev !== info.dev ||
        stat.ino !== info.ino ||
        stat.size > 4 * 1024 * 1024
      ) {
        return modelError('MODEL_IMPORT_READ_FAILED', '本机配置文件类型或大小不受支持。');
      }
      const bytes = Buffer.alloc(4 * 1024 * 1024 + 1);
      const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0);
      if (bytesRead > 4 * 1024 * 1024) {
        return modelError('MODEL_IMPORT_READ_FAILED', '本机配置文件过大，请手动导入精简配置。');
      }
      return bytes
        .subarray(0, bytesRead)
        .toString('utf8')
        .replace(/^\uFEFF/, '');
    } finally {
      await handle.close();
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return null;
    }
    throw error;
  }
}

function dynamicSecret(value: string): boolean {
  return value.includes('{env:') || value.includes('{file:');
}

function sourceIssue(error: unknown): LocalModelSourceResult['status'] {
  const code = (error as { code?: string }).code;
  return code === 'EACCES' || code === 'EPERM' || code === 'MODEL_IMPORT_READ_FAILED'
    ? 'read-error'
    : 'invalid';
}

async function inspectSimple(
  source: 'claude-code' | 'codex',
  root: string,
): Promise<LocalModelSourceResult> {
  try {
    if (source === 'codex') {
      const raw = await staticFile(root, 'config.toml');
      return { source, status: raw === null ? 'missing' : 'unsupported-format', drafts: [] };
    }
    const raw = await staticFile(root, 'settings.json');
    if (raw === null) {
      return { source, status: 'missing', drafts: [] };
    }
    const config = record(JSON.parse(raw));
    const env = record(config.env ?? {});
    const models = [
      'ANTHROPIC_MODEL',
      'ANTHROPIC_DEFAULT_SONNET_MODEL',
      'ANTHROPIC_DEFAULT_HAIKU_MODEL',
      'ANTHROPIC_DEFAULT_OPUS_MODEL',
    ].flatMap((key) => (env[key] === undefined ? [] : [text(env[key])]));
    const key = env.ANTHROPIC_AUTH_TOKEN ?? env.ANTHROPIC_API_KEY;
    const endpoint =
      env.ANTHROPIC_BASE_URL === undefined ? null : safeEndpoint(env.ANTHROPIC_BASE_URL);
    const hasCredential = typeof key === 'string' && key.trim() !== '' && !key.includes('${');
    const configured = endpoint !== null || models.length > 0 || hasCredential;
    return {
      source,
      status: configured ? 'unsupported-protocol' : 'needs-input',
      drafts: [],
      configuration: {
        protocol: 'anthropic-messages',
        endpoint,
        models: [...new Set(models)],
        hasCredential,
      },
    };
  } catch (error) {
    return { source, status: sourceIssue(error), drafts: [] };
  }
}

function openCodeConfig(id: string, raw: unknown, authentication: Record<string, unknown>) {
  const provider = record(raw);
  const options = record(provider.options ?? {});
  const auth = record(authentication[id] ?? {});
  const key = options.apiKey ?? (auth.type === 'api' ? auth.key : undefined);
  if (provider.npm !== '@ai-sdk/openai-compatible') {
    return { status: 'unsupported-protocol' as const };
  }
  if (typeof key !== 'string' || key.trim() === '' || dynamicSecret(key)) {
    return { status: 'needs-input' as const };
  }
  const models = record(provider.models ?? {});
  const name = typeof provider.name === 'string' ? provider.name : id;
  return {
    status: 'ready' as const,
    config: {
      format: 'topos-model-config',
      version: { major: 1, minor: 0 },
      channels: [
        {
          exportId: id,
          displayName: name,
          protocol: 'openai-compatible',
          baseUrl: safeEndpoint(options.baseURL ?? options.baseUrl),
          auth: 'bearer',
        },
      ],
      profiles: Object.entries(models).map(([modelId, value]) => {
        const model = record(value);
        return {
          exportId: modelId,
          channelRef: id,
          displayName: typeof model.name === 'string' ? model.name : modelId,
          remoteModelId: modelId,
          purpose: 'chat',
          inputModalities: ['text'],
          outputModalities: ['text'],
          defaults: { purpose: 'chat' },
        };
      }),
      credentials: { [id]: key },
    },
  };
}

async function scanOpenCode(
  root: string,
  authRoot: string,
  exchange: ModelExchange,
): Promise<LocalModelSourceResult> {
  const source = 'opencode' as const;
  const made: Preview[] = [];
  try {
    const raw = await staticFile(root, 'opencode.json');
    if (raw === null) {
      const jsonc = await staticFile(root, 'opencode.jsonc');
      return { source, status: jsonc === null ? 'missing' : 'unsupported-format', drafts: [] };
    }
    const auth = await staticFile(authRoot, 'auth.json');
    const authentication = record(JSON.parse(auth ?? '{}'));
    const providers = record(record(JSON.parse(raw)).provider ?? {});
    if (Object.keys(providers).length > 50) {
      return { source, status: 'invalid', drafts: [] };
    }
    const snapshot = digest([raw, auth]);
    const revalidate = async () => {
      if (
        digest([
          await staticFile(root, 'opencode.json'),
          await staticFile(authRoot, 'auth.json'),
        ]) !== snapshot
      ) {
        modelError('MODEL_IMPORT_SOURCE_CHANGED', '本机配置已变化，请重新扫描后确认。');
      }
    };
    let status: LocalModelSourceResult['status'] = 'needs-input';
    for (const [id, value] of Object.entries(providers)) {
      const item = openCodeConfig(id, value, authentication);
      status = item.status;
      if ('config' in item) {
        made.push(await exchange.preview(JSON.stringify(item.config), 'file', revalidate));
      }
    }
    return { source, status: made.length > 0 ? 'ready' : status, drafts: made };
  } catch (error) {
    for (const draft of made) {
      exchange.cancel(draft.draftId);
    }
    return { source, status: sourceIssue(error), drafts: [] };
  }
}

/** 只由宿主可信环境调用；RPC 不接受路径覆盖，也不联网或启动客户端。 */
export async function scanLocalModelSources(
  context: LocalModelSourceContext,
  exchange: ModelExchange,
): Promise<readonly LocalModelSourceResult[]> {
  const config = context.env.XDG_CONFIG_HOME ?? join(context.home, '.config');
  const data = context.env.XDG_DATA_HOME ?? join(context.home, '.local/share');
  return Promise.all([
    inspectSimple('claude-code', context.env.CLAUDE_CONFIG_DIR ?? join(context.home, '.claude')),
    scanOpenCode(join(config, 'opencode'), join(data, 'opencode'), exchange),
    inspectSimple('codex', context.env.CODEX_HOME ?? join(context.home, '.codex')),
  ]);
}
