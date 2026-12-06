import { isAbsolute, join } from 'node:path';
import { parse as parseToml } from 'smol-toml';
import { ModelExchange } from './model-exchange.js';
import { digest, modelError, record } from './model-management-values.js';
import { staticFile } from './local-model-import-files.js';
import { isEndpointProtocol } from '@topos/core';
import { entryConfig, field, summary, summaryConfig } from './local-model-import-mapping.js';
import {
  parseLocalModelSources,
  type LocalModelSource,
  type LocalSourceFile,
} from './local-model-import-schema.js';

export interface LocalModelSourceContext {
  readonly home: string;
  readonly env: Readonly<Record<string, string | undefined>>;
}
type Preview = Awaited<ReturnType<ModelExchange['preview']>>;
export interface LocalModelSourceResult {
  readonly source: string;
  readonly sourceLabel: string;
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
    readonly protocol: string;
    readonly endpoint: string | null;
    readonly models: readonly string[];
    readonly hasCredential: boolean;
  };
}
function sourceIssue(error: unknown): LocalModelSourceResult['status'] {
  const code = (error as { code?: string }).code;
  return code === 'EACCES' || code === 'EPERM' || code === 'MODEL_IMPORT_READ_FAILED'
    ? 'read-error'
    : 'invalid';
}
function fileRoot(context: LocalModelSourceContext, file: LocalSourceFile): string {
  const override = file.root.env ? context.env[file.root.env] : undefined;
  if (override !== undefined && !isAbsolute(override)) {
    return modelError('MODEL_IMPORT_READ_FAILED', '本机配置目录必须是绝对路径。');
  }
  return join(override ?? join(context.home, ...file.root.home), ...(file.root.suffix ?? []));
}
async function readSource(context: LocalModelSourceContext, source: LocalModelSource) {
  const values: Record<string, string | null> = {};
  const primary = source.files.find((file) => file.id === source.mapping?.file);
  if (primary) {
    values[primary.id] = await staticFile(
      fileRoot(context, primary),
      primary.name,
      primary.maxBytes,
    );
  }
  for (const file of source.files) {
    if (file === primary) {
      continue;
    }
    if (file.format === 'opaque' && primary && values[primary.id] !== null) {
      continue;
    }
    if (file.format !== 'opaque' && primary && values[primary.id] === null) {
      continue;
    }
    values[file.id] = await staticFile(fileRoot(context, file), file.name, file.maxBytes);
  }
  return values;
}
/** 摘要型来源没能落成配置时：读到了东西但协议不支持，还是缺端点或静态凭据。 */
function incompleteSummaryStatus(
  configuration: NonNullable<LocalModelSourceResult['configuration']>,
): LocalModelSourceResult['status'] {
  const found =
    configuration.endpoint !== null ||
    configuration.models.length > 0 ||
    configuration.hasCredential;
  return found && !isEndpointProtocol(configuration.protocol)
    ? 'unsupported-protocol'
    : 'needs-input';
}
async function scanSource(
  context: LocalModelSourceContext,
  source: LocalModelSource,
  exchange: ModelExchange,
): Promise<LocalModelSourceResult> {
  const made: Preview[] = [];
  const result = (
    status: LocalModelSourceResult['status'],
    configuration?: LocalModelSourceResult['configuration'],
  ): LocalModelSourceResult => ({
    source: source.id,
    sourceLabel: source.label,
    status,
    drafts: made,
    ...(configuration ? { configuration } : {}),
  });
  try {
    const raw = await readSource(context, source);
    const mapping = source.mapping;
    if (!mapping || raw[mapping.file] === null) {
      return result(
        Object.values(raw).some((value) => value !== null) ? 'unsupported-format' : 'missing',
      );
    }
    const documents: Record<string, unknown> = {};
    for (const file of source.files) {
      if (file.format !== 'opaque' && raw[file.id] !== null) {
        const text = raw[file.id]!;
        documents[file.id] = record(file.format === 'toml' ? parseToml(text) : JSON.parse(text));
      }
    }
    const snapshot = digest(raw);
    const revalidate = async () => {
      if (digest(await readSource(context, source)) !== snapshot) {
        modelError('MODEL_IMPORT_SOURCE_CHANGED', '本机配置已变化，请重新扫描后确认。');
      }
    };
    const configuration = summary(source, documents);
    if (configuration) {
      const config = summaryConfig(source, documents);
      if (config) {
        made.push(await exchange.preview(JSON.stringify(config), 'file', revalidate));
        return result('ready', configuration);
      }
      return result(incompleteSummaryStatus(configuration), configuration);
    }
    if (mapping.kind !== 'entries') {
      return result('needs-input');
    }
    const entries = record(field(documents[mapping.file], mapping.entries) ?? {});
    if (Object.keys(entries).length > (mapping.maxEntries ?? 50)) {
      return result('invalid');
    }
    let status: LocalModelSourceResult['status'] = 'needs-input';
    for (const [id, value] of Object.entries(entries)) {
      const item = entryConfig(id, value, documents, mapping);
      status = item.status;
      if ('config' in item) {
        made.push(await exchange.preview(JSON.stringify(item.config), 'file', revalidate));
      }
    }
    return result(made.length ? 'ready' : status);
  } catch (error) {
    for (const draft of made) {
      exchange.cancel(draft.draftId);
    }
    made.length = 0;
    return result(sourceIssue(error));
  }
}
/** 只由宿主可信环境调用；RPC 不接受路径覆盖，也不联网或启动客户端。 */
export async function scanLocalModelSources(
  context: LocalModelSourceContext,
  exchange: ModelExchange,
  sources: readonly LocalModelSource[],
): Promise<readonly LocalModelSourceResult[]> {
  const validated = parseLocalModelSources({ version: 1, sources });
  return Promise.all(validated.map((source) => scanSource(context, source, exchange)));
}
