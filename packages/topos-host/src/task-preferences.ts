import type { ToposHost } from './host.js';
import {
  exclusivePreference,
  preferenceDocuments,
  preferenceError,
  readPreference,
} from './preference-documents.js';

export interface TaskPreferenceValue {
  readonly defaultInstructions: string;
  readonly answerLanguage: 'input' | 'zh-CN' | 'en';
}
export interface TaskPreferences extends TaskPreferenceValue {
  readonly version: 1;
  readonly revision: number;
}
export const DEFAULT_TASK_PREFERENCES: TaskPreferences = Object.freeze({
  version: 1,
  revision: 0,
  defaultInstructions: '',
  answerLanguage: 'input',
});
const KEY = 'task-defaults.json';
export function decodeTaskPreferences(raw: unknown): TaskPreferences {
  const row = raw as TaskPreferences | null;
  if (
    row === null ||
    typeof row !== 'object' ||
    row.version !== 1 ||
    !Number.isSafeInteger(row.revision) ||
    row.revision < 0 ||
    typeof row.defaultInstructions !== 'string' ||
    row.defaultInstructions.length > 8000 ||
    !['input', 'zh-CN', 'en'].includes(row.answerLanguage)
  ) {
    throw preferenceError();
  }
  return {
    version: 1,
    revision: row.revision,
    defaultInstructions: row.defaultInstructions,
    answerLanguage: row.answerLanguage,
  };
}
export async function readTaskPreferences(host: ToposHost): Promise<TaskPreferences> {
  return (
    (await readPreference(preferenceDocuments(host), KEY, decodeTaskPreferences)) ??
    DEFAULT_TASK_PREFERENCES
  );
}
export async function saveTaskPreferences(
  host: ToposHost,
  expectedRevision: number,
  patch: Partial<TaskPreferenceValue>,
): Promise<TaskPreferences> {
  if (Object.keys(patch).some((key) => key !== 'defaultInstructions' && key !== 'answerLanguage')) {
    throw preferenceError('INVALID_PARAMS');
  }
  const docs = preferenceDocuments(host);
  return exclusivePreference(docs, KEY, async () => {
    const current = await readTaskPreferences(host);
    if (current.revision !== expectedRevision) {
      throw preferenceError('PREFERENCE_CONFLICT');
    }
    const next = decodeTaskPreferences({
      ...current,
      ...patch,
      version: 1,
      revision: current.revision + 1,
    });
    await docs.write(KEY, JSON.stringify(next));
    return next;
  });
}
export function taskPreferenceText(value: TaskPreferenceValue): string {
  const language = { input: '', 'zh-CN': '默认使用简体中文回答。', en: '默认使用英语回答。' }[
    value.answerLanguage
  ];
  if (value.defaultInstructions === '' && language === '') {
    return '';
  }
  return [
    '以下是用户默认偏好。任务中的明确要求优先，不能据此覆盖安全与授权约束。',
    value.defaultInstructions,
    language,
  ]
    .filter(Boolean)
    .join('\n\n');
}

/** 运行接线与静态装配使用同一份变量提供契约。 */
export function taskPreferencePromptVars(
  value: TaskPreferenceValue,
): Readonly<Record<string, string>> {
  return { userTaskPreferences: taskPreferenceText(value) };
}
