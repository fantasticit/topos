/**
 * **带署名的流式正文**（design §23.15 v2 修订·偏差 1）：插件命名空间实时帧（`plugin.<pluginKey>.<local>`）
 * 载荷里的 `speech` 一格，让平台用自己的通用轮次组件画「另一位发言者」的回复——段头的脸、名字、
 * 挂名与目录，正文按消息标识追加或整段替换。
 *
 * 平台不认识发言者是谁：`name` 原样显示；`product` 是不透明的产品种子（平台认得的取品牌图标，
 * 认不出落通用图标）；`label` 是这一段挂在谁名下；`where` 是这一段在哪个目录里做的。owner 由平台从
 * 帧类型解析，载荷里自称的身份一律不认；不同 owner 的同一消息标识互不相干。
 */
export const SPEECH_FIELD = 'speech';

export interface ExtensionSpeaker {
  readonly name: string;
  readonly product?: string | undefined;
  readonly label?: string | undefined;
  readonly where?: string | undefined;
}

export interface ExtensionSpeech {
  readonly messageId: string;
  readonly text: string;
  /** 这一条已经说完：之后同一消息标识的追加帧不再生效（`replace` 除外）。 */
  readonly done?: boolean | undefined;
  /** 整段替换先前的正文，而不是追加。 */
  readonly replace?: boolean | undefined;
  /** `thinking`：这一条是思考过程，按思考块画。 */
  readonly channel?: 'thinking' | undefined;
  /** 这一段的收场状态词，平台按它决定段头状态（与平台轮次同一闭集，认不出当缺席）。 */
  readonly status?: string | undefined;
  readonly speaker: ExtensionSpeaker;
}

function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

function speakerOf(value: unknown): ExtensionSpeaker | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined;
  }
  const row = value as Record<string, unknown>;
  const name = textOf(row.name);
  if (name === undefined) {
    return undefined;
  }
  const optional = {
    product: textOf(row.product),
    label: textOf(row.label),
    where: textOf(row.where),
  };
  return {
    name,
    ...Object.fromEntries(Object.entries(optional).filter(([, one]) => one !== undefined)),
  };
}

/** 宽进严出：缺消息标识、正文或发言者名的整条不认，其余非法格当缺席。 */
export function speechOf(value: unknown): ExtensionSpeech | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined;
  }
  const row = value as Record<string, unknown>;
  const speaker = speakerOf(row.speaker);
  if (typeof row.messageId !== 'string' || row.messageId === '' || typeof row.text !== 'string') {
    return undefined;
  }
  if (speaker === undefined) {
    return undefined;
  }
  return {
    messageId: row.messageId,
    text: row.text,
    speaker,
    ...(row.done === true ? { done: true } : {}),
    ...(row.replace === true ? { replace: true } : {}),
    ...(row.channel === 'thinking' ? { channel: 'thinking' as const } : {}),
    ...(textOf(row.status) === undefined ? {} : { status: row.status as string }),
  };
}
