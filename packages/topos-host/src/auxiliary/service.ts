import { createHash } from 'node:crypto';
import type { ToposHost } from '../host.js';
import { historyRecords } from '../history/history-read.js';
import { readTaskMetadata } from '../task-metadata.js';
import { generateAuxiliary, automaticTitle, stopAuxiliaryCalls } from './calls.js';
import { readAuxiliaryRoute } from './routes.js';
const services = new WeakMap<ToposHost, { stop: () => void; pending: Set<Promise<void>> }>();
/** 正常终态才触发标题；从真实用户任务读取，不把新建/重放误当作完成。 */
export function startAuxiliaryService(host: ToposHost) {
  const pending = new Set<Promise<void>>();
  const stop = host.onEnvelope((event) => {
    if (event.type !== 'status' || event.phase !== 'idle') {
      return;
    }
    const live = host.sessions.get(event.sessionId);
    if (live === undefined) {
      return;
    }
    const ref = { workspaceId: live.workspaceId, sessionId: event.sessionId };
    const task = (async () => {
      const workspace = await host.workspaceOf(ref.workspaceId);
      if (
        (await readTaskMetadata(workspace, ref.sessionId)) !== undefined ||
        (await automaticTitle(host, ref)) !== undefined
      ) {
        return;
      }
      const route = await readAuxiliaryRoute(host, 'title-generation');
      if (!route.value.enabled) {
        return;
      }
      const history = await historyRecords(host, ref);
      const last = history.records.at(-1)?.value;
      if (last?.type !== 'run.settled' || last.status !== 'ok') {
        return;
      }
      const requestId = `automatic-title-${createHash('sha256')
        .update(JSON.stringify([ref, history.historyRevision]))
        .digest('hex')}`;
      await generateAuxiliary(host, { ref, purpose: 'title-generation', requestId });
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
