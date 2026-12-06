/**
 * **引擎会话的插话（U08 / E6）。**
 *
 * 平台在一轮进行中把用户插的那一句交给本插件（认领结果的 `steer`），这里按会话找到这一轮正在跑的
 * 常驻原生会话，交给它在当前步骤结束后读入（Codex `turn/steer`，Claude Code 的流式输入）。适配器
 * 在这一轮真正跑起来之后才绑上投递函数、收场即解绑；没绑上（还没起来、已收场、每轮新起进程的那条
 * 路）一律答不收，由平台退回排队。
 *
 * 收下之后按「模型可见即已记录」把这一句记进会话日志（`delivery: 'steer'`），会话记录重建上下文与
 * 历史回放都看得到它。
 */
import type { PluginSessionRef, PluginSessionSteerInput } from '@topos/plugin-node-api';

import { isEngineProfile } from '../../engine/engines.js';
import type { ProviderSteerPort } from '../../ports.js';
import type { ExternalTask } from '../../task-types.js';
import type { ExternalSessionInputContext } from './context.js';

type Deliver = (text: string) => Promise<boolean>;

export function createEngineSteering() {
  const bound = new Map<string, Deliver>();
  return Object.freeze({
    /** 这条任务这一轮的插话入口：只给引擎会话（召唤、同伴与成员任务不收插话）。 */
    portFor(task: ExternalTask): ProviderSteerPort | undefined {
      if (!isEngineProfile(task.profile)) {
        return undefined;
      }
      return Object.freeze({
        bind(deliver: Deliver) {
          bound.set(task.sessionId, deliver);
          return () => {
            if (bound.get(task.sessionId) === deliver) {
              bound.delete(task.sessionId);
            }
          };
        },
      });
    },
    /** 交给这条会话此刻在跑的那一轮；没绑上或本机程序不收即 `false`。 */
    async deliver(sessionId: string, text: string): Promise<boolean> {
      const deliver = bound.get(sessionId);
      if (deliver === undefined) {
        return false;
      }
      try {
        return await deliver(text);
      } catch {
        return false;
      }
    },
  });
}

export type EngineSteering = ReturnType<typeof createEngineSteering>;

/** 认领结果的 `steer`：交给本机程序，收下即记进会话日志。 */
export async function steerEngineSession(
  host: ExternalSessionInputContext,
  steering: EngineSteering,
  session: PluginSessionRef,
  input: PluginSessionSteerInput,
): Promise<boolean> {
  if (!(await steering.deliver(session.sessionId, input.text))) {
    return false;
  }
  const runtime = host.runtime();
  await runtime.ready;
  const owner = await runtime.openSession(session.workspaceId, session.sessionId);
  await owner.log.append([
    {
      type: 'user.message',
      text: input.text,
      at: input.at,
      delivery: 'steer',
      ...(input.inputId === undefined ? {} : { inputId: input.inputId }),
    },
  ]);
  return true;
}
