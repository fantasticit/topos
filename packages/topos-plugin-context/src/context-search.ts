/** 词法发现不返回正文；先持久授权，再交给 blob_read 有界读取。 */
import type {
  BlobStore,
  SessionLog,
  StoredRecord,
  SessionEvent,
  Tool,
  ToolContext,
} from '@topos/core';
import {
  fieldOf,
  stringField,
  toolFailure,
  searchableSnapshotsOf,
  type SourceSnapshot,
  ViewCommitError,
  type ViewEdit,
} from '@topos/core/extension';

export const CONTEXT_SEARCH_TOOL_NAME = 'context_search';
interface SearchOptions {
  readonly log: SessionLog;
  readonly blobs: BlobStore;
  readonly audience?: Readonly<Record<string, string>>;
}
function recoveryCopy(snapshot: SourceSnapshot): boolean {
  return snapshot.content.some(
    (block) =>
      block.kind === 'tool_use' && [CONTEXT_SEARCH_TOOL_NAME, 'blob_read'].includes(block.name),
  );
}
function corpusOf(
  records: readonly StoredRecord<SessionEvent>[],
  audience?: Readonly<Record<string, string>>,
): readonly SourceSnapshot[] {
  const copies = new Set(
    records.flatMap(({ value }) =>
      value.type === 'assistant.message'
        ? (value.toolCalls ?? [])
            .filter((call) => [CONTEXT_SEARCH_TOOL_NAME, 'blob_read'].includes(call.name))
            .map((call) => call.callId)
        : [],
    ),
  );
  return searchableSnapshotsOf(records, audience).filter(
    (snapshot) =>
      !recoveryCopy(snapshot) &&
      !snapshot.content.some((block) => block.kind === 'tool_result' && copies.has(block.callId)),
  );
}
function textOf(snapshot: SourceSnapshot): string {
  return JSON.stringify({ content: snapshot.content, result: snapshot.toolResult })
    .normalize('NFKC')
    .toLowerCase();
}
async function archiveOf(
  options: SearchOptions,
  snapshot: SourceSnapshot,
  records: readonly StoredRecord<SessionEvent>[],
) {
  const raw = records.find((record) => record.seq === snapshot.source.seq)?.value;
  if (raw?.type === 'tool.result' && raw.locator !== undefined) {
    const stat = await options.blobs.stat(raw.locator);
    if (stat === undefined || (raw.bytes !== undefined && raw.bytes !== stat.bytes)) {
      return undefined;
    }
    return { locator: raw.locator, bytes: stat.bytes };
  }
  const body = raw?.type === 'user.message' ? raw.text : JSON.stringify(snapshot);
  if (new TextDecoder().decode(new TextEncoder().encode(body)) !== body) {
    return undefined;
  }
  return options.blobs.put(new TextEncoder().encode(body));
}

function searchArgsOf(input: unknown) {
  const query = stringField(input, 'query');
  const exact = fieldOf(input, 'sourceSeq');
  const after = fieldOf(input, 'afterSeq') ?? 0;
  const limit = fieldOf(input, 'limit') ?? 5;
  if (query === undefined || query.length > 256) {
    return undefined;
  }
  if (
    !Number.isSafeInteger(after) ||
    Number(after) < 0 ||
    !Number.isSafeInteger(limit) ||
    Number(limit) < 1 ||
    Number(limit) > 10
  ) {
    return undefined;
  }
  if (exact !== undefined && (!Number.isSafeInteger(exact) || Number(exact) < 1)) {
    return undefined;
  }
  const terms = query.normalize('NFKC').toLowerCase().trim().split(/\s+/u).filter(Boolean);
  if (terms.length === 0 && exact === undefined) {
    return undefined;
  }

  return { terms, exact: exact as number | undefined, after: Number(after), limit: Number(limit) };
}

async function publishMaps(
  options: SearchOptions,
  records: readonly StoredRecord<SessionEvent>[],
  edits: readonly ViewEdit[],
  context: ToolContext,
): Promise<boolean> {
  if (edits.length > 0) {
    try {
      await options.log.append(
        [
          {
            type: 'session.view-commit',
            version: 1,
            sourceSessionId: options.log.sessionId,
            baseThroughSeq: records.at(-1)?.seq ?? 0,
            ...(options.audience === undefined ? {} : { audience: options.audience }),
            edits,
          },
        ],
        { signal: context.signal },
      );
    } catch (error) {
      if (error instanceof ViewCommitError && error.code === 'STALE_BASE') {
        return false;
      }
      throw error;
    }
  }

  return true;
}

async function search(options: SearchOptions, input: unknown, context: ToolContext) {
  const args = searchArgsOf(input);
  if (!args) {
    return toolFailure(
      'invalid-input',
      '请提供最多256字符的query或正整数sourceSeq；afterSeq为非负整数，limit为1至10。',
    );
  }
  const { terms, exact, after, limit } = args;
  const records = await options.log.records();
  const found = corpusOf(records, options.audience).filter(
    (snapshot) =>
      snapshot.source.seq > Number(after) &&
      (exact === undefined || snapshot.source.seq === exact) &&
      terms.every((term) => textOf(snapshot).includes(term)),
  );
  const hits: unknown[] = [];
  const edits: ViewEdit[] = [];
  for (const snapshot of found.slice(0, Number(limit))) {
    if (context.signal?.aborted) {
      break;
    }
    const archive = await archiveOf(options, snapshot, records);
    if (archive === undefined) {
      continue;
    }
    const hit = {
      source: snapshot.source,
      role: snapshot.role,
      sourceType: snapshot.sourceType,
      at: snapshot.at ?? null,
      archive,
      range: { from: 0, to: archive.bytes },
      completeWithinRepresentation: true,
      representation: archiveRepresentationOf(snapshot, records),
    };
    if (
      JSON.stringify([...hits, hit]).length >
      (context.outputBudget?.maxCodeUnits ?? 8000) - 512
    ) {
      break;
    }
    edits.push({ kind: 'map', sources: [snapshot.source], archive });
    hits.push(hit);
  }
  if (context.signal?.aborted) {
    return toolFailure('command-failed', '历史检索已取消。');
  }
  if (!(await publishMaps(options, records, edits, context))) {
    return toolFailure('command-failed', '会话已更新，请重新检索。');
  }
  const last = edits.at(-1)?.sources[0]?.seq ?? Number(after);
  return {
    ok: true,
    output: JSON.stringify({
      indexScope: 'authorized-recorded-model-body',
      indexedThrough: records.at(-1)?.seq ?? 0,
      fullBlobCorpusIndexed: false,
      hits,
      nextAfterSeq: found.some((snapshot) => snapshot.source.seq > last) ? last : null,
    }),
  };
}
function archiveRepresentationOf(
  snapshot: SourceSnapshot,
  records: readonly StoredRecord<SessionEvent>[],
): string {
  const raw = records.find((record) => record.seq === snapshot.source.seq)?.value;
  if (raw?.type === 'user.message') {
    return 'original-user-text';
  }
  if (raw?.type === 'tool.result' && raw.locator !== undefined) {
    return 'full-tool-output';
  }
  return 'recorded-model-body';
}
export function createContextSearchTool(options: SearchOptions): Tool {
  return {
    name: CONTEXT_SEARCH_TOOL_NAME,
    kind: 'read',
    description:
      '按词法或原始消息序号发现当前会话的历史来源。仅返回来源与完整引用，不返回正文；用 blob_read 按字节读取核实。词法索引仅覆盖已授权的原始日志模型表示，不保证覆盖转存输出的未记录中段。',
    inputSchema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: '最多256字符，空白分词同时匹配；空字符串配合 sourceSeq 精确发现。',
        },
        sourceSeq: { type: 'integer' },
        afterSeq: { type: 'integer' },
        limit: { type: 'integer' },
      },
      required: ['query'],
    },
    async execute(input, context) {
      return search(options, input, context);
    },
  };
}
