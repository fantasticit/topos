import type {
  LocalReferenceResolver,
  LocalReferenceVerdict,
} from '@/shared/ui/LocalReferenceProvider.js';
import { classifyWorkspaceReference } from '@/features/workspaces/model/index.js';
import { codeOf, messageOf } from '@/shared/lib/report-error.js';

/** UX-01 ⑤ / UX-04 的说明：发生了什么、为什么、下一步。 */
const OUTSIDE_REASON = '无法在应用内预览：此路径不在当前工作区内。可在文件管理器中按此路径查找。';
const LINK_REASON =
  '无法在应用内预览：此路径经过符号链接，应用只打开工作区内的普通文件。可在文件管理器中按此路径查找。';

const REJECTED: Record<string, string> = {
  WORKSPACE_BROWSER_OUTSIDE: OUTSIDE_REASON,
  WORKSPACE_BROWSER_LINK: LINK_REASON,
};

/**
 * 会话视图注入给正文的本地引用解析器（design.md D2–D4）。
 *
 * - 渲染：按 `classifyWorkspaceReference` 判；绝对路径先画成文件链接；
 * - 点击：相对路径直接在右栏「工作区文件」打开；绝对路径先请宿主换算，宿主判越界或经符号链接时
 *   不打开、回降级档并给出说明（UX-04）；其余失败（连接断开等）只提示，不把链接判死——那不是
 *   这条路径本身的结论。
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
        input.notify(reason ?? messageOf(cause));
        return reason === undefined
          ? { kind: 'file', path: target.path }
          : { kind: 'unavailable', reason };
      }
    },
  };
}
