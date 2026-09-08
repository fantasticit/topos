import { createLiveSession } from '@/app/composition/app-flows.js';

/** 等新会话建立成功后再预填；失败时不把新请求放入旧会话。 */
export async function composeTask(
  text: string,
  ...args: Parameters<typeof createLiveSession>
): Promise<void> {
  const sessionId = await createLiveSession(...args);
  if (sessionId !== null) {
    args[3]({ type: 'compose-prompt', text });
  }
}

/** 技能也必须等新会话建立后再插入，避免旧编辑器消费后随切换丢失。 */
export async function composeSkillTask(
  skill: string,
  ...args: Parameters<typeof createLiveSession>
): Promise<void> {
  const sessionId = await createLiveSession(...args);
  if (sessionId !== null) {
    args[3]({ type: 'compose-skill', skill });
    args[3]({ type: 'route', route: 'launchpad' });
  }
}
