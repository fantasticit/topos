/**
 * **这条会话带哪个团队**，一份会话级的具名小文档。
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
 * ## 三种状态，不是两种
 *
 * 「没选过」「选了某个团队」「显式选了不带团队」必须分得开。合成两种的自然写法是
 * 「清空 = 删掉记录」，而那样下一次读会退回环境变量——**用户关掉的团队自己回来了**。
 * 因此文档存在与否本身是第一维，内容里的 `team` 是否为 `null` 是第二维。
 *
 * ## 这里不校验团队存不存在
 *
 * 校验要读工作区的团队目录，而那是 `run-driver.ts` 装配时本来就要做的事
 * （它还要 `assertTeamExpertsExist`）。在这里再判一次就有了两处判定，两处迟早漂移。
 * 本模块只管存取；拒绝一个不存在的团队发生在**写入的调用点**（`team.select` 与
 * `team_start`），那里手边就有工作区。
 */
import path from 'node:path';

import type { WorkspaceContext } from '@topos/core';

/** 文档形态。留成对象而不是裸字符串：将来要记"谁在什么时候选的"时不必换格式。 */
interface SessionTeamDoc {
  /** `null` = 显式选了不带团队。字段缺失按 `null` 处理。 */
  readonly team: string | null;
}

function keyOf(workspace: WorkspaceContext, sessionId: string): string {
  return path.join(workspace.scope.paths.sessions, sessionId, 'team.json');
}

function teamOf(raw: string): string | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    const value = (parsed as SessionTeamDoc | null)?.team;
    return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
  } catch {
    /*
     * 坏掉的文档按**显式的"不带团队"**处理，不退回环境变量。
     *
     * 两个方向都想过：退回环境变量会让一次文件损坏静默恢复成一个用户没选过的团队
     * （而团队定义的是编排权）；抛错会让这条会话再也打不开。落在"不带团队"上是
     * 三者里唯一既不放权、又不把会话锁死的那个。
     */
    return null;
  }
}

/**
 * 这条会话最终带哪个团队。`undefined` = 不带。
 *
 * `env` 由调用方给（`host.env`），本模块不读 `process.env`：宿主的测试要能在同一个
 * 进程里跑出两种环境，而读全局的那一版做不到。
 */
export async function readSessionTeam(
  workspace: WorkspaceContext,
  sessionId: string,
  env: Readonly<Record<string, string | undefined>>,
): Promise<string | undefined> {
  const raw = await workspace.process.docs.read(keyOf(workspace, sessionId));
  if (raw === null) {
    const initial = env.TOPOS_TEAM?.trim();
    return initial === undefined || initial === '' ? undefined : initial;
  }
  return teamOf(raw) ?? undefined;
}

/** 记下这条会话带哪个团队。`undefined` = 显式选"不带"，**不是**"回到没选过"。 */
export async function writeSessionTeam(
  workspace: WorkspaceContext,
  sessionId: string,
  team: string | undefined,
): Promise<void> {
  const doc: SessionTeamDoc = {
    team: team === undefined || team.trim() === '' ? null : team.trim(),
  };
  await workspace.process.docs.write(
    keyOf(workspace, sessionId),
    `${JSON.stringify(doc, null, 2)}\n`,
  );
}
