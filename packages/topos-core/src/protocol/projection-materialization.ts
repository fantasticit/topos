import type { ExtensionDisplay } from './presentation.js';

export const MODEL_PROJECTION_RECEIPT_TYPE = 'topos.projection.model-materialized';
export const UI_PRESENTATION_RECEIPT_TYPE = 'topos.projection.ui-materialized';

export type ProjectionContentBlock =
  | { readonly kind: 'text' | 'reasoning'; readonly text: string }
  | { readonly kind: 'blob'; readonly locator: string; readonly mediaType?: string }
  | {
      readonly kind: 'tool_use';
      readonly callId: string;
      readonly name: string;
      readonly input?: unknown;
    }
  | {
      readonly kind: 'tool_result';
      readonly callId: string;
      readonly output: string;
      readonly isError?: boolean;
    };

export type ProjectionOperationV1 =
  | { readonly kind: 'system'; readonly content: readonly ProjectionContentBlock[] }
  | {
      readonly kind: 'message';
      readonly role: ModelRole;
      readonly content: readonly ProjectionContentBlock[];
    }
  | {
      readonly kind: 'replace';
      readonly role: ModelRole;
      readonly replacesThroughSeq: number;
      readonly content: readonly ProjectionContentBlock[];
      readonly audience?: Readonly<Record<string, string>>;
    }
  | {
      readonly kind: 'slot';
      readonly slot: string;
      readonly role: ModelRole;
      readonly content: readonly ProjectionContentBlock[];
      readonly audience?: Readonly<Record<string, string>>;
    };

export type ModelProjectionV1 =
  | { readonly version: 1; readonly kind: 'operation'; readonly operation: ProjectionOperationV1 }
  | { readonly version: 1; readonly kind: 'none' };

export type UiPresentationV1 =
  | { readonly version: 1; readonly kind: 'descriptor'; readonly descriptor: ExtensionDisplay }
  | {
      readonly version: 1;
      readonly kind: 'surface-instance';
      readonly surfaceId: string;
      readonly schemaVersion: number;
      readonly payloadRef:
        | { readonly kind: 'inline'; readonly digest: string }
        | { readonly kind: 'blob'; readonly locator: string; readonly digest: string };
      readonly fallback: ExtensionDisplay;
    }
  | { readonly version: 1; readonly kind: 'none' };

interface ReceiptIdentityV1 {
  readonly version: 1;
  readonly sessionId: string;
  readonly targetSeq: number;
  readonly targetEventDigest: string;
  readonly projectorVersion: string;
  readonly compatDigest: `sha256:${string}`;
}

export type ProjectionReceiptV1 =
  | (ReceiptIdentityV1 & {
      readonly type: typeof MODEL_PROJECTION_RECEIPT_TYPE;
      readonly receiptKind: 'model-projection';
      readonly projection: ModelProjectionV1;
    })
  | (ReceiptIdentityV1 & {
      readonly type: typeof UI_PRESENTATION_RECEIPT_TYPE;
      readonly receiptKind: 'ui-presentation';
      readonly presentation: UiPresentationV1;
    });

type Raw = Readonly<Record<string, unknown>>;
type ModelRole = 'system' | 'user' | 'assistant' | 'tool';

function ownRecord(value: unknown): Raw | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined;
  }
  return value as Raw;
}

function own(raw: Raw, key: string): unknown {
  return Object.hasOwn(raw, key) ? raw[key] : undefined;
}

function nonEmpty(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function digest(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
}

function artifactDigest(value: unknown): value is `sha256:${string}` {
  return typeof value === 'string' && /^sha256:[a-f0-9]{64}$/.test(value);
}

function onlyKeys(raw: Raw, allowed: readonly string[]): boolean {
  return Object.keys(raw).every((key) => allowed.includes(key));
}

function roleOf(value: unknown): ModelRole | undefined {
  return value === 'system' || value === 'user' || value === 'assistant' || value === 'tool'
    ? value
    : undefined;
}

function contentBlockOf(value: unknown): ProjectionContentBlock | undefined {
  const raw = ownRecord(value);
  if (raw === undefined) {
    return undefined;
  }
  const kind = own(raw, 'kind');
  if ((kind === 'text' || kind === 'reasoning') && typeof own(raw, 'text') === 'string') {
    return { kind, text: own(raw, 'text') as string };
  }
  if (kind === 'blob' && nonEmpty(own(raw, 'locator'))) {
    const mediaType = own(raw, 'mediaType');
    if (mediaType !== undefined && typeof mediaType !== 'string') {
      return undefined;
    }
    return {
      kind,
      locator: own(raw, 'locator') as string,
      ...(mediaType === undefined ? {} : { mediaType }),
    };
  }
  if (kind === 'tool_use' && nonEmpty(own(raw, 'callId')) && nonEmpty(own(raw, 'name'))) {
    return {
      kind,
      callId: own(raw, 'callId') as string,
      name: own(raw, 'name') as string,
      ...(Object.hasOwn(raw, 'input') ? { input: raw.input } : {}),
    };
  }
  if (
    kind === 'tool_result' &&
    nonEmpty(own(raw, 'callId')) &&
    typeof own(raw, 'output') === 'string'
  ) {
    const isError = own(raw, 'isError');
    if (isError !== undefined && typeof isError !== 'boolean') {
      return undefined;
    }
    return {
      kind,
      callId: own(raw, 'callId') as string,
      output: own(raw, 'output') as string,
      ...(isError === undefined ? {} : { isError }),
    };
  }
  return undefined;
}

function contentOf(value: unknown): readonly ProjectionContentBlock[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const content = value.map(contentBlockOf);
  return content.every((block) => block !== undefined)
    ? (content as ProjectionContentBlock[])
    : undefined;
}

function audienceOf(value: unknown): Readonly<Record<string, string>> | undefined {
  if (value === undefined) {
    return undefined;
  }
  const raw = ownRecord(value);
  return raw !== undefined && Object.values(raw).every((item) => typeof item === 'string')
    ? (raw as Readonly<Record<string, string>>)
    : undefined;
}

function operationOf(value: unknown): ProjectionOperationV1 | undefined {
  const raw = ownRecord(value);
  const kind = raw === undefined ? undefined : own(raw, 'kind');
  const content = raw === undefined ? undefined : contentOf(own(raw, 'content'));
  if (raw === undefined || content === undefined) {
    return undefined;
  }
  if (kind === 'system') {
    return { kind, content };
  }
  const role = roleOf(own(raw, 'role'));
  if (role === undefined) {
    return undefined;
  }
  if (kind === 'message') {
    return { kind, role, content };
  }
  const audienceValue = own(raw, 'audience');
  const audience = audienceOf(audienceValue);
  if (audienceValue !== undefined && audience === undefined) {
    return undefined;
  }
  if (
    kind === 'replace' &&
    Number.isSafeInteger(own(raw, 'replacesThroughSeq')) &&
    Number(own(raw, 'replacesThroughSeq')) >= 0
  ) {
    return {
      kind,
      role,
      replacesThroughSeq: Number(own(raw, 'replacesThroughSeq')),
      content,
      ...(audience === undefined ? {} : { audience }),
    };
  }
  if (kind === 'slot' && nonEmpty(own(raw, 'slot'))) {
    return {
      kind,
      slot: own(raw, 'slot') as string,
      role,
      content,
      ...(audience === undefined ? {} : { audience }),
    };
  }
  return undefined;
}

export function modelProjectionOf(value: unknown): ModelProjectionV1 | undefined {
  const raw = ownRecord(value);
  if (raw === undefined || own(raw, 'version') !== 1) {
    return undefined;
  }
  if (own(raw, 'kind') === 'none') {
    return { version: 1, kind: 'none' };
  }
  const operation =
    own(raw, 'kind') === 'operation' ? operationOf(own(raw, 'operation')) : undefined;
  return operation === undefined ? undefined : { version: 1, kind: 'operation', operation };
}

function displayBlockOf(value: unknown): boolean {
  const raw = ownRecord(value);
  const kind = raw === undefined ? undefined : own(raw, 'kind');
  if (raw === undefined) {
    return false;
  }
  if (kind === 'text') {
    const format = own(raw, 'format');
    return (
      onlyKeys(raw, ['kind', 'text', 'format']) &&
      typeof own(raw, 'text') === 'string' &&
      (format === undefined || format === 'markdown' || format === 'plain' || format === 'prose')
    );
  }
  if (kind === 'fields' && onlyKeys(raw, ['kind', 'fields']) && Array.isArray(own(raw, 'fields'))) {
    return (own(raw, 'fields') as unknown[]).every((field) => {
      const item = ownRecord(field);
      return (
        item !== undefined &&
        onlyKeys(item, ['key', 'value']) &&
        typeof own(item, 'key') === 'string' &&
        Object.hasOwn(item, 'value')
      );
    });
  }
  if (kind === 'chips' && onlyKeys(raw, ['kind', 'chips']) && Array.isArray(own(raw, 'chips'))) {
    return (own(raw, 'chips') as unknown[]).every((chip) => {
      if (typeof chip === 'string') {
        return true;
      }
      const item = ownRecord(chip);
      return (
        item !== undefined &&
        onlyKeys(item, ['label', 'tone']) &&
        typeof own(item, 'label') === 'string' &&
        (own(item, 'tone') === undefined || typeof own(item, 'tone') === 'string')
      );
    });
  }
  if (kind === 'items' && onlyKeys(raw, ['kind', 'items']) && Array.isArray(own(raw, 'items'))) {
    return (own(raw, 'items') as unknown[]).every((entry) => {
      const item = ownRecord(entry);
      return (
        item !== undefined &&
        onlyKeys(item, ['label', 'tone', 'state', 'tag']) &&
        typeof own(item, 'label') === 'string' &&
        ['tone', 'state', 'tag'].every(
          (key) => own(item, key) === undefined || typeof own(item, key) === 'string',
        )
      );
    });
  }
  return false;
}

function displayOf(value: unknown): ExtensionDisplay | undefined {
  const raw = ownRecord(value);
  if (
    raw === undefined ||
    !onlyKeys(raw, [
      'title',
      'icon',
      'tone',
      'initiallyExpanded',
      'tag',
      'summary',
      'state',
      'blocks',
    ]) ||
    !nonEmpty(own(raw, 'title')) ||
    ['icon', 'tone', 'tag', 'summary', 'state'].some(
      (key) => own(raw, key) !== undefined && typeof own(raw, key) !== 'string',
    ) ||
    (own(raw, 'initiallyExpanded') !== undefined &&
      typeof own(raw, 'initiallyExpanded') !== 'boolean') ||
    (own(raw, 'blocks') !== undefined &&
      (!Array.isArray(own(raw, 'blocks')) ||
        !(own(raw, 'blocks') as unknown[]).every(displayBlockOf)))
  ) {
    return undefined;
  }
  return raw as unknown as ExtensionDisplay;
}

export function uiPresentationOf(value: unknown): UiPresentationV1 | undefined {
  const raw = ownRecord(value);
  if (raw === undefined || own(raw, 'version') !== 1) {
    return undefined;
  }
  const kind = own(raw, 'kind');
  if (kind === 'none') {
    return { version: 1, kind };
  }
  const descriptor = displayOf(own(raw, 'descriptor'));
  if (kind === 'descriptor') {
    return descriptor === undefined ? undefined : { version: 1, kind, descriptor };
  }
  const fallback = displayOf(own(raw, 'fallback'));
  const ref = ownRecord(own(raw, 'payloadRef'));
  if (
    kind !== 'surface-instance' ||
    !nonEmpty(own(raw, 'surfaceId')) ||
    !Number.isSafeInteger(own(raw, 'schemaVersion')) ||
    Number(own(raw, 'schemaVersion')) < 1 ||
    fallback === undefined ||
    ref === undefined ||
    !digest(own(ref, 'digest'))
  ) {
    return undefined;
  }
  const refKind = own(ref, 'kind');
  let payloadRef: Extract<UiPresentationV1, { kind: 'surface-instance' }>['payloadRef'] | undefined;
  if (refKind === 'inline') {
    payloadRef = { kind: refKind, digest: own(ref, 'digest') as string };
  } else if (refKind === 'blob' && nonEmpty(own(ref, 'locator'))) {
    payloadRef = {
      kind: refKind,
      locator: own(ref, 'locator') as string,
      digest: own(ref, 'digest') as string,
    };
  }
  return payloadRef === undefined
    ? undefined
    : {
        version: 1,
        kind,
        surfaceId: own(raw, 'surfaceId') as string,
        schemaVersion: Number(own(raw, 'schemaVersion')),
        payloadRef,
        fallback,
      };
}

export function projectionReceiptOf(value: unknown): ProjectionReceiptV1 | undefined {
  const raw = ownRecord(value);
  if (
    raw === undefined ||
    own(raw, 'version') !== 1 ||
    !nonEmpty(own(raw, 'sessionId')) ||
    !Number.isSafeInteger(own(raw, 'targetSeq')) ||
    Number(own(raw, 'targetSeq')) < 1 ||
    !digest(own(raw, 'targetEventDigest')) ||
    !nonEmpty(own(raw, 'projectorVersion')) ||
    !artifactDigest(own(raw, 'compatDigest'))
  ) {
    return undefined;
  }
  const identity = {
    version: 1 as const,
    sessionId: own(raw, 'sessionId') as string,
    targetSeq: Number(own(raw, 'targetSeq')),
    targetEventDigest: own(raw, 'targetEventDigest') as string,
    projectorVersion: own(raw, 'projectorVersion') as string,
    compatDigest: own(raw, 'compatDigest') as `sha256:${string}`,
  };
  if (
    own(raw, 'type') === MODEL_PROJECTION_RECEIPT_TYPE &&
    own(raw, 'receiptKind') === 'model-projection'
  ) {
    const projection = modelProjectionOf(own(raw, 'projection'));
    return projection === undefined
      ? undefined
      : {
          ...identity,
          type: MODEL_PROJECTION_RECEIPT_TYPE,
          receiptKind: 'model-projection',
          projection,
        };
  }
  if (
    own(raw, 'type') === UI_PRESENTATION_RECEIPT_TYPE &&
    own(raw, 'receiptKind') === 'ui-presentation'
  ) {
    const presentation = uiPresentationOf(own(raw, 'presentation'));
    return presentation === undefined
      ? undefined
      : {
          ...identity,
          type: UI_PRESENTATION_RECEIPT_TYPE,
          receiptKind: 'ui-presentation',
          presentation,
        };
  }
  return undefined;
}
