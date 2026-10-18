/**
 * 技能的**停用集**：用户级 DocStore 文档 `users/<userId>/skills/state.json`。
 *
 * ## 为什么在用户级、按名称
 *
 * 技能的安装落点本来就是用户级（`<home>/users/<uid>/skills`，跟着人走），停用是同一个人对「我有哪些
 * 技能」的取舍。按工作区记会让同一个人换个工作区就得重新停用一遍。名字取不含命名空间的
 * 裸名，同名的多层来源一并停用。代价：无法让某个工作区单独停用某个技能（非目标）。
 *
 * ## 损坏时宁可多给，不可少给
 *
 * 文档读不出来（JSON 不合法、版本不识、字段形状不对）一律按「没有停用任何技能」处理，并带
 * `error: true`，由界面提示。因为状态文件坏了就让整个技能目录消失，比多给一个技能严重得多。
 * 反过来，写入时不沿用损坏内容：一次新的停用操作整体改写为合法文档。
 */
import { isSafePathSegment, userDataDocKey, type DocStore } from '@topos/core';

export const SKILL_STATE_VERSION = 1;

type Docs = Pick<DocStore, 'read' | 'write'> & Partial<Pick<DocStore, 'runExclusive'>>;

export interface SkillState {
  readonly disabled: ReadonlySet<string>;
  /** 文档存在但读不出来；此时 `disabled` 为空。 */
  readonly error: boolean;
}

const queues = new WeakMap<object, Promise<unknown>>();

function assertUser(userId: string): void {
  if (!isSafePathSegment(userId)) {
    throw new Error('用户标识无效，无法读写技能的启用状态。');
  }
}

export function skillStateKey(userId: string): string {
  assertUser(userId);
  return userDataDocKey(userId, 'skills', 'state.json');
}

function parse(raw: string | null): SkillState {
  if (raw === null) {
    return { disabled: new Set(), error: false };
  }
  try {
    const value = JSON.parse(raw) as { version?: unknown; disabled?: unknown };
    if (
      value.version !== SKILL_STATE_VERSION ||
      !Array.isArray(value.disabled) ||
      !value.disabled.every((name) => typeof name === 'string')
    ) {
      return { disabled: new Set(), error: true };
    }
    return { disabled: new Set(value.disabled as string[]), error: false };
  } catch {
    return { disabled: new Set(), error: true };
  }
}

export async function readSkillState(docs: Docs, userId: string): Promise<SkillState> {
  return parse(await docs.read(skillStateKey(userId)));
}

export async function readDisabledSkills(docs: Docs, userId: string): Promise<ReadonlySet<string>> {
  return (await readSkillState(docs, userId)).disabled;
}

/** 读改写串行化：有跨进程临界区用临界区，没有则至少在本进程内排队。 */
function exclusive<T>(docs: Docs, key: string, task: () => Promise<T>): Promise<T> {
  if (docs.runExclusive !== undefined) {
    return docs.runExclusive(key, task);
  }
  const next = (queues.get(docs) ?? Promise.resolve()).then(task);
  queues.set(
    docs,
    next.catch(() => undefined),
  );
  return next;
}

async function mutate(
  docs: Docs,
  userId: string,
  change: (disabled: Set<string>) => boolean,
): Promise<void> {
  const key = skillStateKey(userId);
  await exclusive(docs, key, async () => {
    const disabled = new Set((await readSkillState(docs, userId)).disabled);
    if (!change(disabled)) {
      return;
    }
    await docs.write(
      key,
      JSON.stringify({ version: SKILL_STATE_VERSION, disabled: [...disabled].sort() }),
    );
  });
}

export async function setSkillEnabled(
  docs: Docs,
  userId: string,
  name: string,
  enabled: boolean,
): Promise<void> {
  if (!isSafePathSegment(name)) {
    throw new Error(`技能名不合法：${name}。`);
  }
  await mutate(docs, userId, (disabled) => {
    if (enabled) {
      return disabled.delete(name);
    }
    const had = disabled.has(name);
    disabled.add(name);
    return !had;
  });
}

/** 技能被删光后清理停用集，免得日后重装同名技能时「莫名是停用的」。名字不在时不写盘。 */
export async function forgetDisabledSkill(docs: Docs, userId: string, name: string): Promise<void> {
  await mutate(docs, userId, (disabled) => disabled.delete(name));
}
