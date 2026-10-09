import { randomUUID } from 'node:crypto';

import { EXPERT_PACKAGE_SUMMON_PROVIDER } from '@topos/core/protocol';
import { currentModelProfile, expertsWithPlugins, type InputResponder } from '@topos/core';
import { createPluginExtensionSlotAccess, planPluginRunPreparations } from '@topos/plugin-runtime';

import { enabledPluginIdsOf } from './enabled-plugin-set.js';
import { autoCompactEnabled, readDesktopConfig } from './desktop-config.js';
import type { ToposHost } from './host.js';
import { hostExpertPackagesOf, hostPackagedExpertsOf } from './host-expert-packages.js';
import { readModelDoc } from './model-doc.js';
import { drainAfterRun } from './run-queue.js';
import { readSessionSummon } from './session-summon.js';
import type { RunSubmit } from './types.js';

const activePreparations = new WeakMap<ToposHost, Set<() => void>>();

/** 关闭组合根时收回尚未完成的插件准备任务。 */
export function stopPluginRunPreparations(host: ToposHost): void {
  for (const stop of activePreparations.get(host) ?? []) {
    stop();
  }
  activePreparations.delete(host);
}

/** 插件准备不占运行名额；完成后仍回到原队列，重新取得预算并保持串行约束。 */
export async function deferPluginRunPreparation(
  host: ToposHost,
  submit: RunSubmit,
): Promise<boolean> {
  if (submit.pluginPreparationComplete === true || submit.preapproval !== undefined) {
    return false;
  }
  const workspace = await host.workspaceOf(host.sessions.require(submit.sessionId).workspaceId);
  const controller = new AbortController();
  const ask = preparationResponder(host, submit.sessionId);
  const selected = await readSessionSummon(workspace, submit.sessionId);
  const modelDoc = await readModelDoc(host.process.docs);
  const profile = currentModelProfile({
    ...modelDoc,
    ...(submit.modelProfileId === undefined ? {} : { currentId: submit.modelProfileId }),
  })?.profile;
  const contextWindow =
    typeof profile?.contextWindow === 'number' &&
    Number.isInteger(profile.contextWindow) &&
    profile.contextWindow > 0
      ? profile.contextWindow
      : undefined;
  const experts = expertsWithPlugins(workspace.experts, await hostPackagedExpertsOf(host));
  const preparation = await planPluginRunPreparations(
    host.pluginContributions,
    {
      workspace,
      model: {
        ...(contextWindow === undefined ? {} : { contextWindowTokens: contextWindow }),
      },
      policy: {
        automaticModelHistoryRewrite: autoCompactEnabled(readDesktopConfig(host.process.home)),
      },
      experts,
      expertPackages: await hostExpertPackagesOf(host),
      ...(selected?.provider === EXPERT_PACKAGE_SUMMON_PROVIDER
        ? { selectedExpertPackageId: selected.id }
        : {}),
      sessionId: submit.sessionId,
      environment: host.env,
      input: ask,
      signal: controller.signal,
      extensionSlots: createPluginExtensionSlotAccess(host.pluginContributions),
    },
    await enabledPluginIdsOf(host),
  );
  if (!preparation.required) {
    return false;
  }
  const { sessionId } = submit;
  const abort = (reason: string) => {
    controller.abort(reason);
    host.requests.dropSession(sessionId);
  };
  const stop = () => abort('宿主已关闭');
  const active = activePreparations.get(host) ?? new Set<() => void>();
  active.add(stop);
  activePreparations.set(host, active);
  host.sessions.bindAbort(sessionId, abort);
  host.emitStatus(sessionId, 'running');
  host.journalOf(sessionId, randomUUID());
  void preparation
    .wait()
    .then(() => {
      controller.signal.throwIfAborted();
      host.sessions.requeueFront(sessionId, {
        ...submit,
        id: submit.inputId ?? randomUUID(),
        pluginPreparationComplete: true,
      });
      host.emitQueue(sessionId);
    })
    .catch((error: unknown) => {
      if (!controller.signal.aborted && host.sessions.get(sessionId) !== undefined) {
        host.emitStatus(sessionId, 'error', error instanceof Error ? error.message : String(error));
      }
    })
    .finally(() => {
      active.delete(stop);
      host.requests.dropSession(sessionId);
      host.dropJournal(sessionId);
      if (host.process.disposed || host.sessions.get(sessionId) === undefined) {
        return;
      }
      if (controller.signal.aborted) {
        host.emitStatus(sessionId, 'idle', undefined, true);
      }
      drainAfterRun(host, sessionId);
    });
  return true;
}

function preparationResponder(host: ToposHost, sessionId: string): InputResponder {
  return async (request) => {
    const id = randomUUID();
    const journal = host.journalOf(sessionId, randomUUID());
    const reply = host.requests.parkInput(sessionId, id, request);
    host.emitFrame(sessionId, journal.request(id, request));
    host.emitStatus(sessionId, 'needs-input');
    return reply;
  };
}
