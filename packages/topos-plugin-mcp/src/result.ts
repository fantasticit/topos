import type { BlobStore, ToolAttachmentRef, ToolResult } from '@topos/core';
import { untrustedContentNote } from '@topos/core/extension';

interface McpCallResultLike {
  readonly content?: readonly unknown[] | undefined;
  readonly structuredContent?: unknown;
  readonly isError?: boolean | undefined;
}

export interface McpResultLimits {
  readonly textBlockBytes: number;
  readonly totalTextBytes: number;
  readonly attachmentBytes: number;
  readonly totalAttachmentBytes: number;
}

interface McpToolResultOptions {
  readonly redact?: ((text: string) => string) | undefined;
  readonly containsSecretBytes?: ((bytes: Uint8Array) => boolean) | undefined;
  readonly limits?: McpResultLimits | undefined;
}

interface TextBlock {
  readonly kind: 'text';
  readonly text: string;
}

interface AttachmentBlock {
  readonly kind: 'attachment';
  readonly bytes: Uint8Array;
  readonly mediaType: string;
  readonly name?: string | undefined;
}

type ConvertedBlock = TextBlock | AttachmentBlock;
type PreparedBlock = TextBlock | AttachmentBlock;

const MIB = 1024 * 1024;
export const DEFAULT_MCP_RESULT_LIMITS: McpResultLimits = Object.freeze({
  textBlockBytes: MIB,
  totalTextBytes: 4 * MIB,
  attachmentBytes: 16 * MIB,
  totalAttachmentBytes: 32 * MIB,
});

export class McpResultLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'McpResultLimitError';
  }
}

export class McpResultSafetyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'McpResultSafetyError';
  }
}

export async function mcpToolResult(
  raw: McpCallResultLike,
  blobs: BlobStore,
  options: McpToolResultOptions = {},
): Promise<ToolResult> {
  const limits = options.limits ?? DEFAULT_MCP_RESULT_LIMITS;
  const redact = options.redact ?? ((text: string) => text);
  const pending: ConvertedBlock[] = [];
  for (const block of raw.content ?? []) {
    pending.push(convertBlock(block, limits));
  }
  if (raw.structuredContent !== undefined) {
    pending.push(textBlock(`[结构化数据] ${stableJson(raw.structuredContent)}`, limits));
  }
  assertAttachmentTotal(pending, limits);
  const prepared = pending.map((block) => prepareBlock(block, redact, options, limits));
  assertPreparedTextTotal(prepared, limits);

  const converted: Array<{ readonly text: string; readonly attachment?: ToolAttachmentRef }> = [];
  for (const block of prepared) {
    converted.push(
      block.kind === 'text' ? { text: block.text } : await storeAttachment(block, blobs),
    );
  }
  const body = converted.map((item) => item.text).join('\n');
  // 外部服务器写的文字以 core 的固定前缀开头；只有附件（图片、音频、二进制资源）时不造文本块。
  const output = prepared.some((block) => block.kind === 'text')
    ? `${untrustedContentNote()}\n\n${body}`
    : body;
  const attachments = converted.flatMap((item) =>
    item.attachment === undefined ? [] : [item.attachment],
  );
  return {
    ok: raw.isError !== true,
    output: body === '' ? 'MCP 服务器未返回内容。' : output,
    ...(raw.isError === true ? { code: 'external-tool-failed' as const } : {}),
    ...(attachments.length === 0 ? {} : { attachments }),
  };
}

function convertBlock(raw: unknown, limits: McpResultLimits): ConvertedBlock {
  const block = recordOf(raw);
  if (block?.type === 'text' && typeof block.text === 'string') {
    return textBlock(block.text, limits);
  }
  if (block?.type === 'resource_link') {
    return textBlock(resourceLinkOf(block), limits);
  }
  if (block?.type === 'resource') {
    return embeddedResourceOf(block, limits);
  }
  if ((block?.type === 'image' || block?.type === 'audio') && typeof block.data === 'string') {
    return attachmentBlock(
      block.data,
      stringOr(block.mimeType, 'application/octet-stream'),
      limits,
    );
  }
  const type = typeof block?.type === 'string' ? block.type : 'unknown';
  return textBlock(`[未知内容:${type}] ${stableJson(raw)}`, limits);
}

function resourceLinkOf(block: Record<string, unknown>): string {
  const uri = stringOr(block.uri, '（未提供 URI）');
  const title = stringOr(block.title, stringOr(block.name, '资源'));
  const description = typeof block.description === 'string' ? ` — ${block.description}` : '';
  return `[资源链接] ${title} <${uri}>${description}`;
}

function embeddedResourceOf(
  block: Record<string, unknown>,
  limits: McpResultLimits,
): ConvertedBlock {
  const resource = recordOf(block.resource);
  if (resource === undefined) {
    return textBlock(`[未知内容:resource] ${stableJson(block)}`, limits);
  }
  const uri = stringOr(resource.uri, '（未提供 URI）');
  if (typeof resource.text === 'string') {
    return textBlock(`[文本资源] ${uri}\n${resource.text}`, limits);
  }
  if (typeof resource.blob === 'string') {
    const mediaType = stringOr(resource.mimeType, 'application/octet-stream');
    if (isTextMediaType(mediaType)) {
      const bytes = decodedBase64(resource.blob, limits.textBlockBytes, 'MCP 工具返回的文本资源');
      let text: string;
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      } catch {
        throw new McpResultSafetyError('MCP 工具返回的文本资源不是有效 UTF-8。');
      }
      return textBlock(`[文本资源] ${uri}\n${text}`, limits);
    }
    return attachmentBlock(resource.blob, mediaType, limits, uri);
  }
  return textBlock(`[未知内容:resource] ${stableJson(block)}`, limits);
}

function attachmentBlock(
  base64: string,
  mediaType: string,
  limits: McpResultLimits,
  name?: string,
): AttachmentBlock {
  const bytes = decodedBase64(base64, limits.attachmentBytes, 'MCP 工具返回的单个附件');
  return { kind: 'attachment', bytes, mediaType, ...(name === undefined ? {} : { name }) };
}

async function storeAttachment(
  block: AttachmentBlock,
  blobs: BlobStore,
): Promise<{ readonly text: string; readonly attachment: ToolAttachmentRef }> {
  const stored = await blobs.put(block.bytes);
  const attachment: ToolAttachmentRef = {
    locator: stored.locator,
    mediaType: block.mediaType,
    bytes: stored.bytes,
    ...(block.name === undefined ? {} : { name: block.name }),
  };
  return { text: `[附件] ${block.mediaType} locator=${stored.locator}`, attachment };
}

function textBlock(text: string, limits: McpResultLimits): TextBlock {
  assertBytes(text, limits.textBlockBytes, 'MCP 工具结果单个正文块');
  return { kind: 'text', text };
}

function assertAttachmentTotal(blocks: readonly ConvertedBlock[], limits: McpResultLimits): void {
  const bytes = blocks.reduce(
    (total, block) => total + (block.kind === 'attachment' ? block.bytes.byteLength : 0),
    0,
  );
  if (bytes > limits.totalAttachmentBytes) {
    throw new McpResultLimitError('MCP 工具返回的附件总量超过大小限制。');
  }
}

function prepareBlock(
  block: ConvertedBlock,
  redact: (text: string) => string,
  options: McpToolResultOptions,
  limits: McpResultLimits,
): PreparedBlock {
  if (block.kind === 'text') {
    return textBlock(redact(block.text), limits);
  }
  if (options.containsSecretBytes?.(block.bytes) === true) {
    throw new McpResultSafetyError('MCP 工具返回的二进制附件包含已配置的秘密值。');
  }
  return {
    ...block,
    mediaType: redact(block.mediaType),
    ...(block.name === undefined ? {} : { name: redact(block.name) }),
  };
}

function assertPreparedTextTotal(blocks: readonly PreparedBlock[], limits: McpResultLimits): void {
  // 本地 BlobStore 的定位符是 SHA-256 十六进制摘要；先按最终长度核算，才能保证超限时零写入。
  const locator = '0'.repeat(64);
  const text = blocks
    .map((block) =>
      block.kind === 'text' ? block.text : `[附件] ${block.mediaType} locator=${locator}`,
    )
    .join('\n');
  assertBytes(text, limits.totalTextBytes, 'MCP 工具结果正文总量');
}

function decodedBase64(base64: string, maximum: number, label: string): Uint8Array {
  const compact = base64.replace(/\s/gu, '');
  if (compact.length > Math.ceil(maximum / 3) * 4 + 4) {
    throw new McpResultLimitError(`${label}超过大小限制。`);
  }
  const bytes = Uint8Array.from(Buffer.from(compact, 'base64'));
  if (bytes.byteLength > maximum) {
    throw new McpResultLimitError(`${label}超过大小限制。`);
  }
  return bytes;
}

function isTextMediaType(raw: string): boolean {
  const mediaType = raw.split(';', 1)[0]?.trim().toLowerCase() ?? '';
  return (
    mediaType.startsWith('text/') ||
    mediaType === 'application/json' ||
    mediaType.endsWith('+json') ||
    mediaType === 'application/xml' ||
    mediaType.endsWith('+xml')
  );
}

function assertBytes(text: string, maximum: number, label: string): void {
  if (Buffer.byteLength(text, 'utf8') > maximum) {
    throw new McpResultLimitError(`${label}超过大小限制。`);
  }
}

export function stableJson(value: unknown): string {
  const encoded = JSON.stringify(stableValue(value));
  return encoded === undefined ? 'null' : encoded;
}

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stableValue);
  }
  const record = recordOf(value);
  if (record === undefined) {
    return value;
  }
  return Object.fromEntries(
    Object.keys(record)
      .sort((left, right) => left.localeCompare(right))
      .map((key) => [key, stableValue(record[key])]),
  );
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function stringOr(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback;
}
