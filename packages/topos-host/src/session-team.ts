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
 * **为什么互斥而不是共存**（D4 的裁决，照抄）：团队装的是团章那一节 + 黑板 +
 * 编排权闸门，且团章写着「成员不许派子代理」；而被召唤的专家不是成员、倾向能派。
 * 共存的第一个问题就是「被召唤的专家算不算团队成员」，两条裁决直接对撞。
 * 落在同一个字段上之后，「选一个自动清另一个」不是一条要靠人记得写的规则，
 * **而是这个字段只有一个位置**——两个字段的写法里，「同时带着团队和专家」是一个
 * 表达得出来的状态，迟早有人造出它。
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

import type { WorkspaceContext } from '@topos/core';

/** 召唤得动的两种东西。**闭集**：认不得的取值一律按"不带"处理，不猜。 */
export const SUMMON_KINDS = ['expert', 'team'] as const;
export type SummonKind = (typeof SUMMON_KINDS)[number];

/**
 * 「这一段带着谁」。
 *
 * `id` 对专家/专家团包是**包 id**（＝目录名＝清单里的 `name`，也是自带技能的命名
 * 空间前缀），对 `TEAM.md` 那一路是团队名。取包 id 而不是主 agent 名不是随手定的：
 * `skillsFollowingSummon` 按命名空间过滤，而命名空间就是包 id（`expert-package-skills.ts`）
 * ——取别的会让「自带技能跟着主人走」这条恒空转，而它恒空转时不报错。
 */
export interface SummonRef {
  readonly kind: SummonKind;
  readonly id: string;
}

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
