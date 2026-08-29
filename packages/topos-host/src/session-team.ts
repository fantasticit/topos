/**
 * **这一段会话带着谁**，一份会话级的具名小文档。
 *
 * ## 为什么不能继续用环境变量
 *
 * `TOPOS_TEAM` 是进程级的：一个宿主进程只能有一个团队，且只能在启动时定。桌面端因此
 * 没有任何界面能碰它，用户能做的只有改启动参数再重开——而那台机器上跑着的所有会话
 * 会一起换团队。实测的形态是用户根本测不到团队与黑板。
 *
 * 环境变量**保留为初始值**而不是删掉：删掉的话，既有部署升级之后团队一起消失，
 * 而这件事不报错——模型只会安静地少掉黑板与团章。
 *
 * ## 它装的是一个判别联合，不是一个团队名
 *
 * 原来的类型是 `{ team: string | null }`——**里面没有第二种取值的位置**。
 * 「召唤」（`topos-expert-market` D4，第 8 步）要落在同一个字段上，于是它变成
 * `{ kind: 'expert' | 'team', id } | null`。
 *
 * **那个判别联合本身已经不住在这里了**：`SummonKind` / `SUMMON_KINDS` / `SummonRef`
 * 现在是 `@topos/core/protocol` 的 `summon.ts`，本模块只是把它原样转出。互斥而非共存
 * 那条裁决、以及 `id` 为什么取包 id 的理由，都跟着搬了过去——去那里读，别在这里
 * 再写一份。
 *
 * ## 三种状态，不是两种
 *
 * 「没选过」「选了某个」「显式选了不带」必须分得开。合成两种的自然写法是
 * 「清空 = 删掉记录」，而那样下一次读会退回环境变量——**用户关掉的东西自己回来了**。
 * 因此文档存在与否本身是第一维，内容里那个字段是否为 `null` 是第二维。
 *
 * ## 落盘格式换过一次，旧的那份必须读得回来
 *
 * `{ team: "x" }` 是这个文件在用户盘上**已经有**的形状。读不回来的现象是
 * 「升级之后我选的团队没了」，而无论退回环境变量还是退回"不带"都不报错。
 * 因此 {@link readSessionSummon} 认两种形状，而 {@link writeSessionSummon} 只产出新的
 * ——两种都写才是真正的麻烦：同一份文档里两个字段说了两件事时谁赢，没人答得出。
 *
 * ## 这里不校验那个人存不存在
 *
 * 校验要读工作区的团队目录与这台机器上装着的专家包，而那是装配时本来就要做的事
 * （`run-wiring.ts` 还要 `assertTeamExpertsExist`）。在这里再判一次就有了两处判定，
 * 两处迟早漂移。本模块只管存取；拒绝一个不存在的名字发生在**写入的调用点**
 * （`summon.select` / `team.select` / `team_start`），那里手边就有工作区与宿主。
 */
import path from 'node:path';

import { SUMMON_KINDS } from '@topos/core';
import type { SummonKind, SummonRef, WorkspaceContext } from '@topos/core';

/**
 * 召唤引用**原样转出**，不在这里重新声明一份。
 *
 * 转出而不是让 20 多个既有引用点各自改 import，是为了把改动面收在中转站上；
 * 而**转出的必须是同一个声明**——照抄一份同形状的类型，两处漂开的那一刻不会有任何
 * 编译错误提醒（`@topos/plugin-automation` 的 `types.ts` 里那条裁决说的就是这件事）。
 */
export { SUMMON_KINDS };
export type { SummonKind, SummonRef };

/** 现行文档形态。`null` = 显式选了"不带"。 */
interface SessionSummonDoc {
  readonly summoned: SummonRef | null;
}

function keyOf(workspace: WorkspaceContext, sessionId: string): string {
  return path.join(workspace.scope.paths.sessions, sessionId, 'team.json');
}

function trimmed(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

/**
 * 新格式那一支。**kind 认不得就是"不带"**：猜一个的话，一份从将来某个版本回滚下来
 * 的文档会让用户带上一个他从没选过的人，而那件事不报错。
 */
function refOf(raw: unknown): SummonRef | undefined {
  if (typeof raw !== 'object' || raw === null) {
    return undefined;
  }
  const { kind, id } = raw as { kind?: unknown; id?: unknown };
  const name = trimmed(id);
  if (name === undefined || !(SUMMON_KINDS as readonly unknown[]).includes(kind)) {
    return undefined;
  }
  return { kind: kind as SummonKind, id: name };
}

/**
 * 一份文档的正文 → 它说的是谁。
 *
 * 两种形状按**字段在不在**分流，不按值分流：`{ summoned: null }` 是"新格式、
 * 显式不带"，而 `{}` 与 `{ team: null }` 也都是"不带"。三者殊途同归，但分流的
 * 判据必须是字段的存在性——按值分流的写法会把新格式的"显式不带"错认成旧格式。
 */
function summonOf(raw: string): SummonRef | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    /*
     * 坏掉的文档按**显式的"不带"**处理，不退回环境变量。
     *
     * 两个方向都想过：退回环境变量会让一次文件损坏静默恢复成一个用户没选过的团队
     * （而团队定义的是编排权）；抛错会让这条会话再也打不开。落在"不带"上是
     * 三者里唯一既不放权、又不把会话锁死的那个。
     */
    return undefined;
  }
  if (typeof parsed !== 'object' || parsed === null) {
    return undefined;
  }
  if (Object.prototype.hasOwnProperty.call(parsed, 'summoned')) {
    return refOf((parsed as SessionSummonDoc).summoned);
  }
  // **旧格式**：`{ team: string | null }`。它只表达得了团队那一种取值。
  const team = trimmed((parsed as { team?: unknown }).team);
  return team === undefined ? undefined : { kind: 'team', id: team };
}

/**
 * 这条会话最终带着谁。`undefined` = 谁也不带。
 *
 * `env` 由调用方给（`host.env`），本模块不读 `process.env`：宿主的测试要能在同一个
 * 进程里跑出两种环境，而读全局的那一版做不到。
 *
 * 环境变量那条**只产得出团队**（它叫 `TOPOS_TEAM`），这不是遗漏：给它加一种
 * 「按环境变量召唤一个专家」的语法，等于在没有界面的地方多开一个入口。
 */
export async function readSessionSummon(
  workspace: WorkspaceContext,
  sessionId: string,
  env: Readonly<Record<string, string | undefined>>,
): Promise<SummonRef | undefined> {
  const raw = await workspace.process.docs.read(keyOf(workspace, sessionId));
  if (raw === null) {
    const initial = env.TOPOS_TEAM?.trim();
    return initial === undefined || initial === '' ? undefined : { kind: 'team', id: initial };
  }
  return summonOf(raw);
}

/**
 * 记下这条会话带着谁。`undefined` = 显式选"不带"，**不是**"回到没选过"。
 *
 * 整份覆盖写，**不合并**：合并写会把上一次那一支留在文档里，于是盘上真的出现
 * 「同时带着团队和专家」的字节——互斥这条裁决就白立了。
 */
export async function writeSessionSummon(
  workspace: WorkspaceContext,
  sessionId: string,
  summoned: SummonRef | undefined,
): Promise<void> {
  const doc: SessionSummonDoc = {
    summoned: summoned === undefined ? null : { kind: summoned.kind, id: summoned.id.trim() },
  };
  await workspace.process.docs.write(
    keyOf(workspace, sessionId),
    `${JSON.stringify(doc, null, 2)}\n`,
  );
}
