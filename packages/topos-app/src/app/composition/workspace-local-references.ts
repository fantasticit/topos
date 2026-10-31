import type {
  LocalReferenceResolver,
  LocalReferenceVerdict,
} from '@/shared/ui/LocalReferenceProvider.js';
import { classifyWorkspaceReference } from '@/features/workspaces/model/index.js';
import { codeOf } from '@/shared/lib/report-error.js';

/** UX-01 ⑤ / UX-04 的说明：发生了什么、为什么、下一步。 */
const OUTSIDE_REASON = '无法在应用内预览：此路径不在当前工作区内。可在文件管理器中按此路径查找。';
const LINK_REASON =
  '无法在应用内预览：此路径经过符号链接，应用只打开工作区内的普通文件。可在文件管理器中按此路径查找。';
const DENIED_REASON =
  '无法在应用内预览：应用没有读取此路径的权限。可在系统设置中为应用授予访问权限，或在文件管理器中按此路径查找。';
const UNREADABLE_REASON =
  '无法在应用内预览：系统未能读取此路径。可在文件管理器中确认它可以打开后重试。';
const ROOT_MISSING_REASON =
  '无法在应用内预览：当前工作区的文件夹已不在原来的位置。请确认该文件夹仍然存在，或所在磁盘已连接。';
/** 宿主没给出可认的结论（连接断开等）：只说能做什么，不转述原文——那里可能带着本机路径。 */
const RETRY_REASON = '暂时无法打开此文件：未能完成路径查找。请稍后重试。';

/** 宿主给出了确定结论的拒绝：链接原地转降级档（spec 场景 8）。说明一律按错误码由界面给出。 */
const REJECTED: Record<string, string> = {
  WORKSPACE_BROWSER_OUTSIDE: OUTSIDE_REASON,
  WORKSPACE_BROWSER_LINK: LINK_REASON,
  WORKSPACE_BROWSER_DENIED: DENIED_REASON,
  WORKSPACE_BROWSER_UNREADABLE: UNREADABLE_REASON,
  WORKSPACE_ROOT_MISSING: ROOT_MISSING_REASON,
};

/**
 * 会话视图注入给正文的本地引用解析器（design.md D2–D4）。
 *
 * - 渲染：按 `classifyWorkspaceReference` 判；绝对路径先画成文件链接；
 * - 点击：相对路径直接在右栏「工作区文件」打开；绝对路径先请宿主换算，宿主给出确定拒绝（越界、
 *   符号链接、无权限、无法读取、工作区文件夹缺失）时不打开、回降级档并给出说明（UX-04）；其余失败
 *   （连接断开等）只提示，不把链接判死——那不是这条路径本身的结论。
 * - 提示文字只按错误码取，**从不转述宿主或系统的原文**（spec 场景 8）。
 */
export function createWorkspaceLocalReferences(input: {
  readonly workspaceId: string;
  readonly locate: (workspaceId: string, absolute: string) => Promise<string>;
  readonly openFile: (path: string) => void;
  readonly notify: (reason: string) => void;
}): LocalReferenceResolver {
  const resolve = (raw: string): LocalReferenceVerdict => {
    const target = classifyWorkspaceReference(raw);
    return target.kind === 'outside'
      ? { kind: 'unavailable', reason: OUTSIDE_REASON }
      : { kind: 'file', path: target.path };
  };
  return {
    resolve,
    async open(raw) {
      const target = classifyWorkspaceReference(raw);
      if (target.kind === 'outside') {
        return resolve(raw);
      }
      if (target.kind === 'relative') {
        input.openFile(target.path);
        return { kind: 'file', path: target.path };
      }
      try {
        const path = await input.locate(input.workspaceId, target.path);
        input.openFile(path);
        return { kind: 'file', path };
      } catch (cause) {
        const reason = REJECTED[codeOf(cause) ?? ''];
        input.notify(reason ?? RETRY_REASON);
        return reason === undefined
          ? { kind: 'file', path: target.path }
          : { kind: 'unavailable', reason };
      }
    },
  };
}
