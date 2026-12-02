/** 用户资料是独立的只读通用能力；宿主缺席时不推断姓名。 */
export const PLUGIN_USER_PROFILE_CAPABILITY = 'user.profile';
export interface PluginUserProfileAccess {
  read(): Promise<Readonly<{ displayName?: string | undefined }>>;
}
