/**
 * **把用户给的一份文件交给宿主。两条 RPC，一个落点**（`<工作区根>/uploads/`）。
 *
 * 两条不是并列的，**有路径就走路径**：
 *
 *  - `uploadFilePath` 交的是一条本机路径，宿主自己去读。桌面端有原生文件对话框时
 *    走这条，内容一个字节都不经过渲染层，与文件多大无关。
 *  - `uploadFile` 交的是内容（base64）。这是**没有原生对话框时的回退**（网页、
 *    开发服），以及粘贴与拖放——那两条拿到的本来就是 `File`，说不出自己在盘上的
 *    位置。控制面是 JSON-RPC，塞不下裸字节，所以只能编码；也因此**有天花板**
 *    （`maxInlineUploadBytes()`，界面在读内容之前就按 `size` 拦，见 `attachments.ts`）。
 *
 * **落点两条都由宿主定**：名字里可以有 `../`，而"往哪写"从来不是渲染层说得出的事。
 * 回来的相对路径直接进消息里的芯片——模型据此拿到精确指向。
 *
 * **单独一份文件而不是继续摞在 `host-commands.ts` 里**：那个文件顶着 500 行的上限，
 * 而这两条本来就是一件事的两半，共用同一份回执解读。
 */
import type { HostBridge } from '@/platform/host/host-bridge.js';

/** 把一份文件的内容交给宿主。 */
export async function uploadFile(
  bridge: HostBridge,
  name: string,
  base64Bytes: string,
  workspaceId: string,
): Promise<{ path: string } | undefined> {
  return savedPathOf(
    await bridge.call('workspace.upload', { name, bytes: base64Bytes, workspaceId }),
  );
}

/**
 * 把用户在**系统文件对话框**里挑的那条路径交给宿主，由它自己去读。
 *
 * 一份 200 MiB 的附件走内容那条会把 webview 主线程同步卡住接近一秒或更久（`JSON.stringify`
 * 一次几百 MB 的字符串）、内存撑到被系统杀掉——那正是这条存在的全部理由。
 *
 * 交的是"读哪一份"，不是"写到哪儿去"：落点仍旧由宿主算。
 */
export async function uploadFilePath(
  bridge: HostBridge,
  source: string,
  workspaceId: string,
): Promise<{ path: string } | undefined> {
  return savedPathOf(await bridge.call('workspace.upload-path', { source, workspaceId }));
}

/** 两条共用的回执解读：**拿不到一条非空路径就当没落成**，由调用方决定不插芯片。 */
function savedPathOf(reply: unknown): { path: string } | undefined {
  if (typeof reply !== 'object' || reply === null) {
    return undefined;
  }
  const path = (reply as { path?: unknown }).path;
  return typeof path === 'string' && path !== '' ? { path } : undefined;
}
