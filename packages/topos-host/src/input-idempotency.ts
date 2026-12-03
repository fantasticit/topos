import type { SandboxOption } from './types.js';
import type { UnattendedPreapproval } from '@topos/core';
import { materializePluginSessionPolicy } from '@topos/plugin-runtime';
import { snapshotInput } from './thinking-snapshot.js';
import type { ToposHost } from './host.js';
import type { QueuedInput, HostSession, SubmittedEngine } from './types.js';
import { engineIdentityOf } from './session-engines.js';
import { readSessionLog } from './session-logs.js';
import { randomUUID } from 'node:crypto';
import { requireBackgroundModel } from './local-model-provider.js';
import { claimSessionInput } from './session-input-claim.js';
import { selectInputModel, assertInputModel } from './model-selection.js';
import { modelError } from './model-management-values.js';
import { freezeInputPreferences } from './task-preferences-snapshot.js';
import { assertRestartAllowed } from './restart-readiness.js';
import { prepareInputImages } from './input-images.js';
const submissions = new WeakMap<
  object,
  Map<string, { promise: Promise<unknown>; identity?: string }>
>();
/**
 * 同进程合并表保留多少条。
 *
 * **成功的条目不能直接删**：排队那条路在 `submitOnce` 返回时还没有任何持久记录
 * （`user.message` 要等队列放行、运行真的开跑才落盘），删了就会重复执行。但只增不删
 * 也不行——这张表以宿主为键常驻，长活的 daemon 每收一条外部消息就多一条，没有尽头。
 * 于是取上限淘汰：近处仍然合并，远处回落到会话日志那个持久判据。
 */
const MAX_MERGED_SUBMISSIONS = 1000;

/** 队列阶段同进程合并，运行开始后以会话日志中的输入标识为持久判据。 */
export async function submitOnce<T>(
  owner: object,
  sessionId: string,
  inputId: string,
  read: () => Promise<readonly { value: { type: string; inputId?: string } }[]>,
  submit: () => Promise<T>,
  existing: () => T,
  identity?: string,
): Promise<T> {
  let entries = submissions.get(owner);
  if (entries === undefined) {
    entries = new Map();
    submissions.set(owner, entries);
  }
  const key = JSON.stringify([sessionId, inputId]);
  const pending = entries.get(key);
  if (pending !== undefined) {
    if (pending.identity !== identity) {
      return modelError('MODEL_INPUT_CONFLICT', '该输入已采用其他模型选择，请重新发送。');
    }
    return pending.promise as Promise<T>;
  }
  const result = (async () => {
    if (
      (await read()).some(({ value }) => value.type === 'user.message' && value.inputId === inputId)
    ) {
      return existing();
    }
    return submit();
  })();
  entries.set(key, { promise: result, ...(identity === undefined ? {} : { identity }) });
  for (const oldest of entries.keys()) {
    if (entries.size <= MAX_MERGED_SUBMISSIONS) {
      break;
    }
    entries.delete(oldest);
  }
  try {
    return await result;
  } catch (error) {
    entries.delete(key);
    throw error;
  }
}

export async function submitUserInput(
  host: ToposHost,
  sessionId: string,
  input: Omit<QueuedInput, 'id' | 'at'>,
  dispatch: (input: QueuedInput) => Promise<HostSession>,
  thinkingValue?: string,
): Promise<HostSession> {
  const submit = async () => {
    assertRestartAllowed(host);
    /*
     * 幂等合并之后、主模型解析之前先问认领者：被插件接手的一句不需要主模型（没配模型也
     * 能用），也就不做思考档快照。认领者抛错原样抛给提交方，不回落主模型。
     */
    const raw: QueuedInput = { ...input, id: input.inputId ?? randomUUID(), at: Date.now() };
    if (await claimSessionInput(host, sessionId, raw, false)) {
      return host.sessions.require(sessionId);
    }
    const selected = await selectInputModel(host, sessionId, input);
    const { profile } = await host.requireModel(selected.modelProfileId, selected.selectedModel);
    if (input.pluginSubmission === true) {
      requireBackgroundModel(profile);
    }
    const images = await prepareInputImages(
      host,
      sessionId,
      selected.imageAttachmentPaths,
      profile,
    );
    await freezeInputPreferences(host, sessionId);
    assertRestartAllowed(host);
    return dispatch(
      snapshotInput(
        profile,
        { ...selected, ...images },
        selected.selectedModel?.thinkingValue ?? thinkingValue,
      ),
    );
  };
  if (input.inputId === undefined) {
    return submit();
  }
  return submitOnce(
    host,
    sessionId,
    input.inputId,
    async () => {
      await assertInputModel(host, sessionId, input);
      return readSessionLog(host, host.sessions.require(sessionId).workspaceId, sessionId);
    },
    submit,
    () => host.sessions.require(sessionId),
    input.modelGroupId ?? engineIdentityOf(input.engine),
  );
}

export type SubmitInputArgs = [
  sessionId: string,
  text: string,
  sandboxMode: SandboxOption,
  modelProfileId?: string,
  preapproval?: UnattendedPreapproval,
  inputId?: string,
  thinkingValue?: string,
  annotations?: QueuedInput['annotations'],
  pluginSubmission?: true,
  modelGroupId?: string,
  expectedHistory?: { workspaceId: string; throughSeq: number },
  /** 点名的整会话执行引擎；给了就只交拥有者，没人认领即拒，不解析主模型。 */
  engine?: SubmittedEngine,
  imageAttachmentPaths?: readonly string[],
];

/** 身份与时刻只在首次提交生成，队列恢复复用已记录的输入。 */
export async function submitHostInput(
  host: ToposHost,
  [
    sessionId,
    text,
    sandboxMode,
    modelProfileId,
    preapproval,
    inputId,
    thinkingValue,
    annotations,
    pluginSubmission,
    modelGroupId,
    ,
    engine,
    imageAttachmentPaths,
  ]: SubmitInputArgs,
  dispatch: (sessionId: string, input: QueuedInput) => Promise<HostSession>,
): Promise<HostSession> {
  return submitUserInput(
    host,
    sessionId,
    {
      text,
      preapproval,
      inputId,
      ...(modelGroupId === undefined ? {} : { modelGroupId }),
      ...(pluginSubmission === undefined ? {} : { pluginSubmission }),
      ...(annotations === undefined ? {} : { annotations }),
      ...(engine === undefined ? {} : { engine }),
      ...(imageAttachmentPaths === undefined ? {} : { imageAttachmentPaths }),
      ...(await materializePluginSessionPolicy(host.pluginContributions, {
        runtime: host.process,
        userId: host.userId,
        session: {
          sessionId,
          workspaceId: host.sessions.get(sessionId)?.workspaceId,
        },
        requested: { sandboxMode, modelProfileId },
      })),
    },
    (input) => dispatch(sessionId, input),
    thinkingValue,
  );
}
