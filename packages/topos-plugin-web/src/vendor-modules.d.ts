/** `@joplin/turndown-plugin-gfm` 不带类型声明；本包只用到 `gfm` 这一个插件函数。 */
declare module '@joplin/turndown-plugin-gfm' {
  import type TurndownService from 'turndown';

  export const gfm: TurndownService.Plugin;
}
