/**
 * **这一段会话带着谁**，一份会话级的具名小文档（`<会话目录>/summon.json`）。
 *
 * 引用是开放的 `{ provider, id }`（`@topos/core/protocol` 的 `summon.ts`，硬切 C6-3 / G4）：
 * 平台只认识专家包这一种来源，其余由提供方插件解释。本模块只管存取，不认识任何提供方。
 *
 * ## 三种状态，不是两种
 *
 * 「没选过」「选了某个」「显式选了不带」必须分得开：文档存在与否是第一维，内容里那个字段是否
 * 为 `null` 是第二维。没选过即不带——**进程级的环境变量初值已删除**（design §23.4：CLI 与桌面
 * 宿主都不再由环境变量点名带谁）。
 *
 * ## 旧文档按「未召唤」处理
 *
 * 旧形状（`{ kind, id }` 或更早的 `{ team }`）不解析：§23.3 断代后旧会话不再读取，读不懂的
 * 文档一律等于「不带」，既不放权、也不把会话锁死。旧文件名（`team.json`）同样不再读。
 *
 * ## 这里不校验那个人存不存在
 *
 * 拒绝一个不存在的条目发生在**写入的调用点**（`summon.select` 与运行期改选入口），那里手边
 * 就有工作区、目录与提供方。
 */
import path from 'node:path';

import type { WorkspaceContext } from '@topos/core';
import { summonRefOf, type SummonRef } from '@topos/core/protocol';

/** 现行文档形态。`null` = 显式选了"不带"。 */
interface SessionSummonDoc {
  readonly summoned: SummonRef | null;
}

function keyOf(workspace: WorkspaceContext, sessionId: string): string {
  return path.join(workspace.scope.paths.sessions, sessionId, 'summon.json');
}

function summonOf(raw: string): SummonRef | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    // 坏掉的文档按显式的"不带"处理：既不放权，也不把会话锁死。
    return undefined;
  }
  if (typeof parsed !== 'object' || parsed === null) {
    return undefined;
  }
  return summonRefOf((parsed as Partial<SessionSummonDoc>).summoned);
}

/** 读这条会话带着谁。没选过、选了不带、文档读不懂，都是 `undefined`。 */
export async function readSessionSummon(
  workspace: WorkspaceContext,
  sessionId: string,
): Promise<SummonRef | undefined> {
  const raw = await workspace.process.docs.read(keyOf(workspace, sessionId));
  return raw === null ? undefined : summonOf(raw);
}

/** 写这条会话带着谁（`undefined` 即显式不带）。只产出现行形状。 */
export async function writeSessionSummon(
  workspace: WorkspaceContext,
  sessionId: string,
  summoned: SummonRef | undefined,
): Promise<void> {
  const doc: SessionSummonDoc = {
    summoned:
      summoned === undefined ? null : { provider: summoned.provider, id: summoned.id.trim() },
  };
  await workspace.process.docs.write(
    keyOf(workspace, sessionId),
    `${JSON.stringify(doc, null, 2)}\n`,
  );
}
