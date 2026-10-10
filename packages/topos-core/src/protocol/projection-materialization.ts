import {
  agentEventsPresentationOf,
  type AgentEventsPresentationV1,
} from './agent-events-presentation.js';
import { isDerivedSessionId } from './derived-session.js';
import { displayStepsBlockOf } from './steps-block.js';
import {
  DISPLAY_FILE_STATUSES,
  DISPLAY_MARKS,
  DISPLAY_PLACEMENTS,
  DISPLAY_SURFACES,
  type ExtensionDisplay,
} from './presentation.js';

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
  | AgentEventsPresentationV1
  | { readonly version: 1; readonly kind: 'none' };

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
      (format === undefined ||
        format === 'markdown' ||
        format === 'plain' ||
        format === 'prose' ||
        format === 'callout')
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
  if (kind === 'derived-session') {
    return derivedSessionBlockOf(raw);
  }
  if (kind === 'steps') {
    return displayStepsBlockOf(raw);
  }
  return listBlockOf(raw, kind);
}

/** 只装一张列表的两种块：条目列表与文件块（U14）。 */
const LIST_BLOCKS: Readonly<Record<string, (entry: unknown) => boolean>> = {
  items: displayItemOf,
  files: displayFileOf,
};

function listBlockOf(raw: Raw, kind: unknown): boolean {
  const valid =
    typeof kind === 'string' && Object.hasOwn(LIST_BLOCKS, kind) ? LIST_BLOCKS[kind] : undefined;
  const list = valid === undefined ? undefined : own(raw, kind as string);
  return (
    valid !== undefined &&
    onlyKeys(raw, ['kind', kind as string]) &&
    Array.isArray(list) &&
    (list as unknown[]).every(valid)
  );
}

/** 文件块里的一份（U14）：标识与名称必填，字节数为非负整数，状态在闭集内。 */
function displayFileOf(entry: unknown): boolean {
  const file = ownRecord(entry);
  const bytes = file === undefined ? undefined : own(file, 'bytes');
  return (
    file !== undefined &&
    onlyKeys(file, ['id', 'name', 'bytes', 'mediaType', 'locator', 'status', 'replaces']) &&
    nonEmpty(own(file, 'id')) &&
    nonEmpty(own(file, 'name')) &&
    (bytes === undefined || (Number.isSafeInteger(bytes) && Number(bytes) >= 0)) &&
    ['mediaType', 'locator'].every((key) => optional(file, key, isString)) &&
    optional(file, 'status', inSet(DISPLAY_FILE_STATUSES)) &&
    optional(file, 'replaces', nonEmpty)
  );
}

/** 执行记录入口（U11）：标识必须是派生会话格式，三段称呼非空，`settled` 只许布尔。 */
function derivedSessionBlockOf(raw: Raw): boolean {
  const sessionId = own(raw, 'sessionId');
  return (
    onlyKeys(raw, ['kind', 'sessionId', 'label', 'title', 'subject', 'settled']) &&
    typeof sessionId === 'string' &&
    isDerivedSessionId(sessionId) &&
    ['label', 'title', 'subject'].every((key) => nonEmpty(own(raw, key))) &&
    optional(raw, 'settled', (value) => typeof value === 'boolean')
  );
}

function optional(raw: Raw, key: string, valid: (value: unknown) => boolean): boolean {
  return own(raw, key) === undefined || valid(own(raw, key));
}

function isString(value: unknown): boolean {
  return typeof value === 'string';
}

function inSet(set: readonly string[]): (value: unknown) => boolean {
  return (value) => typeof value === 'string' && set.includes(value);
}

/** 条目标签：字符串，或只带 `label` / `tone` 的一枚。至多两枚（U6）。 */
function displayTagOf(value: unknown): boolean {
  if (typeof value === 'string') {
    return true;
  }
  const tag = ownRecord(value);
  return (
    tag !== undefined &&
    onlyKeys(tag, ['label', 'tone']) &&
    isString(own(tag, 'label')) &&
    optional(tag, 'tone', isString)
  );
}

function tagsOf(value: unknown): boolean {
  return Array.isArray(value) && value.length <= 2 && value.every(displayTagOf);
}

function displayItemOf(entry: unknown): boolean {
  const item = ownRecord(entry);
  return (
    item !== undefined &&
    onlyKeys(item, ['label', 'tone', 'state', 'tags', 'mark', 'focused', 'key']) &&
    isString(own(item, 'label')) &&
    ['tone', 'state'].every((key) => optional(item, key, isString)) &&
    optional(item, 'tags', tagsOf) &&
    optional(item, 'mark', inSet(DISPLAY_MARKS)) &&
    optional(item, 'focused', (value) => typeof value === 'boolean') &&
    optional(item, 'key', nonEmpty)
  );
}

function progressOf(value: unknown): boolean {
  const raw = ownRecord(value);
  const done = raw === undefined ? undefined : own(raw, 'done');
  const total = raw === undefined ? undefined : own(raw, 'total');
  return (
    raw !== undefined &&
    onlyKeys(raw, ['done', 'total']) &&
    Number.isSafeInteger(done) &&
    Number.isSafeInteger(total) &&
    Number(done) >= 0 &&
    Number(total) >= 1 &&
    Number(done) <= Number(total)
  );
}

/** 活动摘要（U7）：类别词必填；状态在标记闭集内；插件不能给徽章上色（没有 `tone`）。 */
function activityOf(value: unknown): boolean {
  const raw = ownRecord(value);
  return (
    raw !== undefined &&
    onlyKeys(raw, [
      'kindLabel',
      'status',
      'statusLabel',
      'progress',
      'detail',
      'tags',
      'waitingLabel',
    ]) &&
    optional(raw, 'tags', tagsOf) &&
    nonEmpty(own(raw, 'kindLabel')) &&
    optional(raw, 'status', inSet(DISPLAY_MARKS)) &&
    ['statusLabel', 'detail', 'waitingLabel'].every((key) => optional(raw, key, isString)) &&
    optional(raw, 'progress', progressOf)
  );
}

/** 只含一个非空字符串字段的小对象（身份章种子、关联键）。 */
function singleKeyOf(field: string): (value: unknown) => boolean {
  return (value) => {
    const raw = ownRecord(value);
    return raw !== undefined && onlyKeys(raw, [field]) && nonEmpty(own(raw, field));
  };
}

/** 身份章：一个非空的种子，外加一个可选的非空图标种子（design §23.22）。 */
function avatarValid(value: unknown): boolean {
  const raw = ownRecord(value);
  return (
    raw !== undefined &&
    onlyKeys(raw, ['seed', 'iconSeed']) &&
    nonEmpty(own(raw, 'seed')) &&
    (own(raw, 'iconSeed') === undefined || nonEmpty(own(raw, 'iconSeed')))
  );
}

/** 活动与身份那几格（U6 / U7，design §23.9）。 */
function activityFieldsValid(raw: Raw): boolean {
  return (
    optional(raw, 'activity', activityOf) &&
    optional(raw, 'status', inSet(DISPLAY_MARKS)) &&
    optional(raw, 'avatar', avatarValid) &&
    optional(raw, 'correlation', singleKeyOf('key')) &&
    optional(raw, 'placement', inSet(DISPLAY_PLACEMENTS)) &&
    optional(raw, 'surface', inSet(DISPLAY_SURFACES))
  );
}

/** 键控两格（G2 / U6）：缺席或非空字符串。 */
function keyedValid(raw: Raw): boolean {
  return ['key', 'absorbsToolCallId'].every(
    (key) => own(raw, key) === undefined || nonEmpty(own(raw, key)),
  );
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
      'key',
      'absorbsToolCallId',
      'avatar',
      'correlation',
      'activity',
      'status',
      'placement',
      'surface',
    ]) ||
    !nonEmpty(own(raw, 'title')) ||
    !keyedValid(raw) ||
    !activityFieldsValid(raw) ||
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

/** 严格读取一份呈现描述（封存、回放共用这一份闭集判据）。 */
export function extensionDisplayOf(value: unknown): ExtensionDisplay | undefined {
  return displayOf(value);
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
  if (kind === 'agent-events') {
    return agentEventsPresentationOf(raw);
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
