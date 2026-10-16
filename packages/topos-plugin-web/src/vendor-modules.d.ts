/** 第三方包缺的或写错模块名的类型声明。`@joplin/turndown-plugin-gfm` 不带类型声明；本包只用到 `gfm`。 */
declare module '@joplin/turndown-plugin-gfm' {
  import type TurndownService from 'turndown';

  export const gfm: TurndownService.Plugin;
}

/**
 * `@mixmark-io/domino` 自带的声明写成了 `declare module 'domino'`，按包名引不到；本包只用到
 * `createDocument`，在这里按包名声明最小形状（不引 DOM 库类型）。
 */
declare module '@mixmark-io/domino' {
  interface DominoNode {
    readonly nodeType: number;
    readonly firstChild: DominoNode | null;
    readonly nextSibling: DominoNode | null;
  }
  interface DominoDocument extends DominoNode {
    readonly body: DominoNode | null;
    readonly documentElement: DominoNode | null;
  }
  const domino: { createDocument(html?: string): DominoDocument };
  export default domino;
}
