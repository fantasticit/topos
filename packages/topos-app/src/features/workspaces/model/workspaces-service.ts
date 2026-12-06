import type { DirectoryListing } from '@/features/workspaces/model/directory-browse.js';
import type {
  WorkspaceFileListing,
  WorkspaceFileRow,
} from '@/features/workspaces/model/workspace-files.js';
export interface WorkspaceService {
  readonly loadWorkspaceFiles: (workspaceId: string) => Promise<WorkspaceFileListing>;
  /** `@` 引用时在整个工作区里按查询检索文件，最相关的在前。 */
  readonly searchWorkspaceFiles: (
    workspaceId: string,
    query: string,
  ) => Promise<readonly WorkspaceFileRow[]>;
  /**
   * 列一层本机目录。**不给路径即由宿主挑起点**（当前工作区的根，没有就是主目录）。
   *
   * 它不认识工作区标识：`path.browse` 答的是「这台机器上这个目录下面有哪些目录」，
   * 而起点由宿主自己算——界面说得出的只有「我此刻站在哪一级」。
   */
  readonly browseDirectories: (target: string | undefined) => Promise<DirectoryListing>;
}
