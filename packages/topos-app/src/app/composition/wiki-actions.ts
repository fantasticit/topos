import { createLiveSession } from '@/app/composition/app-flows.js';

/** 等新会话建立成功后再预填；失败时不把知识库请求放入旧会话。 */
export async function composeWikiTask(
  text: string,
  ...args: Parameters<typeof createLiveSession>
): Promise<void> {
  const sessionId = await createLiveSession(...args);
  if (sessionId !== null) {
    args[3]({ type: 'compose-prompt', text });
  }
}
