/**
 * **一次外部任务在本机能做到什么份上，以及界面怎么把它说出来。**
 *
 * 这份文件里没有 React：它只回答"这一次的授权边界是什么"。放在 model 层是因为
 * 那个边界**是安全事实，不是渲染细节**——它必须能被单独钉住，而不是藏在某个组件
 * 的 JSX 里跟着布局一起漂。
 *
 * 与 `@topos/plugin-external-agent` 的 `ExternalAccess` 同构，但**不 import 它**：
 * 界面包不依赖插件包（包边界），而这里要的只是三个字面量。两边多一档少一档时，
 * `external-grant.test.ts` 会红——它把两边的默认对到同一个断言上。
 */

/** 三档，与三家命令行自己的档位一一对应。 */
export type ExternalGrantLevel = 'read-only' | 'workspace-write' | 'full';

export interface ExternalGrant {
  readonly level: ExternalGrantLevel;
  /** 起始目录之外还够得着哪些目录。 */
  readonly extraDirs: readonly string[];
}

/**
 * **通过 @ 直接指派那条路径的授权边界。**
 *
 * 运行时那一侧不给 `access` 就是最宽档：三家适配器各自写着
 * `danger-full-access` / `bypassPermissions` / `yolo`，一个字都没变过。
 * 界面必须说出运行时真正给的那一档——**把这两个常量往窄里改，屏幕上那句话就与
 * 实际执行对不上**（用户读到"只读"，而那个进程正在改他的文件）；往宽里改则是
 * 直接放宽默认授权。两个方向都由 `external-grant.test.ts` 守着。
 */
export const DIRECT_MENTION_GRANT: ExternalGrant = { level: 'full', extraDirs: [] };

/**
 * 一条路径只摆末端那个名字。整条绝对路径在一行里会把旁边每一样东西挤到换行，
 * 而人认的本来就是末端。
 */
export function pathTail(path: string): string {
  const parts = path.split(/[\\/]/u).filter((part) => part !== '');
  return parts.at(-1) ?? path;
}

/**
 * 收起行那句话的**范围**那一半。
 *
 * **一律不含路径**：范围才是"能动哪儿"的答案，而路径在收起态说出来会与输入框上方
 * 那一格的工作区名撞成同一个词——用户读到的是"这里有两个目录"，那正是这次重做要
 * 消掉的东西。路径只在展开态出现，且只出现一次。
 */
export function grantScopeWord(level: ExternalGrantLevel): string {
  if (level === 'read-only') {
    return '只读';
  }
  return level === 'workspace-write' ? '可修改工作目录' : '不受限制';
}

/** 范围那一档的后果，一句话。展开态再给完整说明。 */
export function grantScopeDetail(level: ExternalGrantLevel): string {
  if (level === 'read-only') {
    return '只读取文件，不做任何修改。';
  }
  if (level === 'workspace-write') {
    return '在起始目录与额外目录内读写，这些目录之外只读。';
  }
  return '可以读写当前登录账户能访问的任何文件；目录不构成强制边界。';
}
