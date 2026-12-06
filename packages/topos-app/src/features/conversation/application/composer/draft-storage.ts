/**
 * **输入框草稿的本机落盘**（与快捷键、检查器显隐同一做法：WebView 本地存储）。
 *
 * 每个草稿键一条记录，只存序列化后的那一行文本（正文 + 已完成附件引用，契约见
 * `attachment-text.ts`）。逐键分开存而不是一整张表：每次按键只重写自己那一条，
 * 不随草稿数量变慢。
 *
 * **缺失、损坏、过期都按空处理**：读不出来的那条顺手删掉，不让它在下一次启动时再坏一次。
 * 本地存储被禁用或写满时静默退回只在本窗口内保留——丢的只是"跨重启"这一半，
 * 当下的编辑不受影响。
 */
const PREFIX = 'topos.composer-draft.v1:';
/** 一份草稿多久没动就不再恢复：被删掉的会话留下的草稿靠它收走。 */
const TTL_MS = 30 * 24 * 60 * 60 * 1000;

interface StoredDraft {
  readonly text: string;
  readonly at: number;
}

function storage(): Storage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

function parsed(raw: string): StoredDraft | undefined {
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null) {
      return undefined;
    }
    const { text, at } = value as Record<string, unknown>;
    return typeof text === 'string' && typeof at === 'number' ? { text, at } : undefined;
  } catch {
    return undefined;
  }
}

let pruned = false;

/** 本窗口第一次读草稿时扫一遍：会话删掉后它的草稿再也不会被按键读到，只能靠这里收走。 */
function pruneOnce(store: Storage, now: number): void {
  if (pruned) {
    return;
  }
  pruned = true;
  const keys = Array.from({ length: store.length }, (_, index) => store.key(index));
  for (const name of keys) {
    if (name === null || !name.startsWith(PREFIX)) {
      continue;
    }
    const draft = parsed(store.getItem(name) ?? '');
    if (draft === undefined || now - draft.at > TTL_MS) {
      store.removeItem(name);
    }
  }
}

export function readStoredDraft(key: string, now = Date.now()): string {
  const store = storage();
  if (store === undefined) {
    return '';
  }
  try {
    pruneOnce(store, now);
    const raw = store.getItem(PREFIX + key);
    if (raw === null) {
      return '';
    }
    const draft = parsed(raw);
    if (draft === undefined || now - draft.at > TTL_MS) {
      store.removeItem(PREFIX + key);
      return '';
    }
    return draft.text;
  } catch {
    return '';
  }
}

/** 空串即删除：发送成功与清空都走这里。 */
export function writeStoredDraft(key: string, text: string, now = Date.now()): void {
  const store = storage();
  if (store === undefined) {
    return;
  }
  try {
    if (text === '') {
      store.removeItem(PREFIX + key);
    } else {
      store.setItem(PREFIX + key, JSON.stringify({ text, at: now } satisfies StoredDraft));
    }
  } catch {
    // 写满或被禁用：本窗口内的草稿仍在内存里，只是不跨重启。
  }
}
