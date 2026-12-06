import { createHash } from 'node:crypto';
import { isDerivedSessionId, isModelCompatible, MAIN_MODEL_REQUIREMENTS } from '@topos/core';
import type { ToposHost } from '../host.js';
import { historyRecords } from '../history/history-read.js';
import { readTaskMetadata, type TaskRef } from '../task-metadata.js';
import { generateAuxiliary, automaticTitle, stopAuxiliaryCalls } from './calls.js';
import { readAuxiliaryRoute } from './routes.js';
const services = new WeakMap<ToposHost, { stop: () => void; pending: Set<Promise<void>> }>();

/**
 * 这一轮收尾之后要不要生成标题、用哪个模型；不生成即 `undefined`。
 *
 * - 用户改过名、已有仍然有效的自动标题、这一轮不是成功收尾：不生成。
 * - 标题来源**从未配置过**（修订号 0）：跟随主模型——不要求用户先去设置里绑一个
 *   辅助模型，标题才不再是第一句话的截断。主模型不可用或不能直连（本机客户端）时不生成。
 * - 配置过就照配置走；显式停用即不生成，不再退回主模型。
 */
export async function automaticTitlePlan(
  host: ToposHost,
  ref: TaskRef,
): Promise<{ readonly profileId: string; readonly historyRevision: number } | undefined> {
  const workspace = await host.workspaceOf(ref.workspaceId);
  if (
    (await readTaskMetadata(workspace, ref.sessionId)) !== undefined ||
    (await automaticTitle(host, ref)) !== undefined
  ) {
    return undefined;
  }
  const history = await historyRecords(host, ref);
  const last = history.records.at(-1)?.value;
  if (last?.type !== 'run.settled' || last.status !== 'ok') {
    return undefined;
  }
  const profileId = await titleProfileOf(host);
  return profileId === undefined
    ? undefined
    : { profileId, historyRevision: history.historyRevision };
}

async function titleProfileOf(host: ToposHost): Promise<string | undefined> {
  const route = await readAuxiliaryRoute(host, 'title-generation');
  if (route.revision === 0) {
    return mainTitleProfile(host);
  }
  return route.value.enabled ? route.value.profileIds[0] : undefined;
}

async function mainTitleProfile(host: ToposHost): Promise<string | undefined> {
  try {
    const { profile } = await host.requireModel();
    return profile.protocol !== 'local-client' &&
      isModelCompatible(profile, MAIN_MODEL_REQUIREMENTS)
      ? profile.id
      : undefined;
  } catch {
    return undefined;
  }
}

/** 正常终态才触发标题；从真实用户任务读取，不把新建/重放误当作完成。派生会话不起标题。 */
export function startAuxiliaryService(host: ToposHost) {
  const pending = new Set<Promise<void>>();
  const stop = host.onEnvelope((event) => {
    if (event.type !== 'status' || event.phase !== 'idle' || isDerivedSessionId(event.sessionId)) {
      return;
    }
    const live = host.sessions.get(event.sessionId);
    if (live === undefined) {
      return;
    }
    const ref = { workspaceId: live.workspaceId, sessionId: event.sessionId };
    const task = (async () => {
      const plan = await automaticTitlePlan(host, ref);
      if (plan === undefined) {
        return;
      }
      const requestId = `automatic-title-${createHash('sha256')
        .update(JSON.stringify([ref, plan.historyRevision]))
        .digest('hex')}`;
      await generateAuxiliary(host, {
        ref,
        purpose: 'title-generation',
        requestId,
        profileId: plan.profileId,
      });
    })().catch(() => undefined);
    pending.add(task);
    void task.finally(() => pending.delete(task));
  }, false);
  services.set(host, { stop, pending });
}
export async function stopAuxiliaryService(host: ToposHost) {
  const service = services.get(host);
  service?.stop();
  services.delete(host);
  await stopAuxiliaryCalls(host);
  await Promise.all(service?.pending ?? []);
}
