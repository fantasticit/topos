/**
 * **写前观察者**：工作区文件端口上的一层薄包装，每一次落盘之前先问组合根给的观察者。
 *
 * 挂在 `ToolContext.fs` 这一处而不是逐个写入工具：内置的写、改两件工具与各插件贡献的
 * 写入工具全都经同一个端口落盘，挂在这里一处即覆盖全部，新加的写入工具不需要有人记得接。
 *
 * 观察者在写之前被 `await`：它要在文件还是原样的那一刻留下改前内容。观察者自己抛错
 * 即这次写入失败——宿主留不下改前内容时宁可不写，也不让一次改动变成无法撤销。
 */
import type { WorkspaceFs } from '../tools/index.js';

export interface WorkspaceWriteObserver {
  /** 即将写入 `absolutePath`（已过边界判定的绝对路径）。此刻文件仍是写入之前的状态。 */
  beforeWrite(absolutePath: string): Promise<void>;
}

export function observedWorkspaceFs(
  fs: WorkspaceFs,
  observer: WorkspaceWriteObserver | undefined,
): WorkspaceFs {
  if (observer === undefined) {
    return fs;
  }
  return {
    readFile: (absolutePath) => fs.readFile(absolutePath),
    exists: (absolutePath) => fs.exists(absolutePath),
    readBytes: (absolutePath) => fs.readBytes(absolutePath),
    listFiles: (absoluteRoot, options) => fs.listFiles(absoluteRoot, options),
    async writeFile(absolutePath, contents) {
      await observer.beforeWrite(absolutePath);
      await fs.writeFile(absolutePath, contents);
    },
    async writeBytes(absolutePath, content) {
      await observer.beforeWrite(absolutePath);
      await fs.writeBytes(absolutePath, content);
    },
  };
}
