/**
 * 会话归属插件缺席时给人看的话（浏览器安全：App 只许引 `@topos/core/protocol`）。
 */
/**
 * 归属插件此刻在插件目录里的处境（design §23.15 主会话裁定 ①）。宿主拒收时只回错误码与插件标识，
 * 两个宿主各自按自己的插件目录解析出这一份，再经 {@link sessionHolderNotice} 拼出给人看的话。
 *
 * - `disabled`：在目录里但没在运行；`title` 是目录上**给人看的显示名**，解析不到即缺席；
 * - `absent`：不在当前版本的插件目录里。
 */
export type SessionHolderStanding =
  { readonly kind: 'disabled'; readonly title?: string | undefined } | { readonly kind: 'absent' };

/** 三段式：发生了什么（`title`）/ 为什么与下一步（`body`）/ 动作去哪（`action`）。 */
export interface SessionHolderNotice {
  readonly title: string;
  readonly body: string;
  readonly action: 'plugins' | 'new-task';
}

/**
 * 归属插件缺席时给用户的话，三档。**任何一档都不回落到包名或插件标识**：解析不到显示名时
 * 用通用说法。两个宿主共用这一份。
 */
export function sessionHolderNotice(standing: SessionHolderStanding): SessionHolderNotice {
  if (standing.kind === 'absent') {
    return {
      title: '此会话无法继续',
      body: '处理它的插件不在当前版本的插件目录中，已有记录仍可查看。如需继续这项工作，请新建任务。',
      action: 'new-task',
    };
  }
  const title = standing.title?.trim();
  if (title === undefined || title === '') {
    return {
      title: '此会话暂时无法继续',
      body: '此会话由一个已停用的插件处理。请打开「插件」页的「插件」页签，启用处理此会话的插件后重试。',
      action: 'plugins',
    };
  }
  return {
    title: '此会话暂时无法继续',
    body: `此会话由「${title}」插件处理，该插件已停用。请打开「插件」页的「插件」页签，在「内置插件」一组中启用「${title}」后重试。`,
    action: 'plugins',
  };
}
