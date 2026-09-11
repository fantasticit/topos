/**
 * 一层本机目录的形状（来自控制面的 `path.browse`）。
 *
 * 与 `workspace-files.ts` 那一份是两件事：那一份答的是「这个工作区里用户放了哪些
 * 文件」，进的是消息里的 mention；这一份答的是「这台机器上这个目录下面有哪些目录」，
 * 用来在**没有原生目录选择器的浏览器里**把一条绝对路径一级一级点出来。
 */
export interface BrowsedDirectory {
  readonly name: string;
  /** 绝对路径。由宿主算出并规范化过，界面原样往回交，不自己拼。 */
  readonly path: string;
}

export interface DirectoryListing {
  /** 当前所在目录的绝对路径。 */
  readonly path: string;
  /** 上一级；`null` 表示已经到可浏览范围的顶端，界面据此禁用「上一级」。 */
  readonly parent: string | null;
  readonly directories: readonly BrowsedDirectory[];
  /** 子目录太多，只列了一部分。**界面必须说出来。** */
  readonly truncated: boolean;
  /** 以 `.` 开头、因而没有列出来的有几个。同样必须说出来。 */
  readonly hidden: number;
}

export const NO_DIRECTORIES: DirectoryListing = {
  path: '',
  parent: null,
  directories: [],
  truncated: false,
  hidden: 0,
};
