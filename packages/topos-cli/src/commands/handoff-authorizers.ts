import { sessionCacheKey, type AuthorizeTask } from '@topos/plugin-external-agent';

/** 授权通道与工作区、会话一起绑定，旧通道退出不能撤销新通道。 */
export function createHandoffAuthorizers() {
  const authorizers = new Map<string, AuthorizeTask>();
  const authorize: AuthorizeTask = (request) =>
    authorizers.get(sessionCacheKey(request.task.workspaceId, request.task.ownerSessionId))?.(
      request,
    ) ?? Promise.resolve(false);
  return {
    authorize,
    register(sessionId: string, workspaceId: string, handler: AuthorizeTask) {
      const key = sessionCacheKey(workspaceId, sessionId);
      authorizers.set(key, handler);
      return () => {
        if (authorizers.get(key) === handler) {
          authorizers.delete(key);
        }
      };
    },
  };
}
