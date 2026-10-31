/**
 * 正文里一条本地引用指向哪里（design.md D3，topos-workspace-file-links）。
 *
 * - `relative`：工作区相对路径，规范化过（去掉 `.` 与空段，`..` 已消掉），直接交给 `workspace.browser.*`；
 * - `absolute`：以 `/` 开头。界面拿不到工作区根目录（`workspace.reveal` 那条既有裁决），在不在工作区里
 *   只有宿主判得了——先按文件链接画，点击时交给 `workspace.browser.locate`（用户裁决 3）；
 * - `outside`：词法上就能确定打不开。
 *
 * **这里不是安全边界**：真正读文件时宿主的 `confinedPath` 仍逐段拒绝 `..`、绝对路径、反斜杠与
 * 符号链接，并用 realpath 复验。界面判错，最坏结果是一个「无法打开」。
 */
import { localReferencePathOf } from '@/shared/lib/local-reference-path.js';

export type WorkspaceReference =
  | { readonly kind: 'relative'; readonly path: string }
  | { readonly kind: 'absolute'; readonly path: string }
  | { readonly kind: 'outside' };

const OUTSIDE: WorkspaceReference = { kind: 'outside' };
// eslint-disable-next-line no-control-regex -- 判的正是控制字符。
const CONTROL = /[\u0000-\u001f\u007f]/;

export function classifyWorkspaceReference(raw: string): WorkspaceReference {
  const clean = localReferencePathOf(raw);
  if (clean.startsWith('/')) {
    return { kind: 'absolute', path: clean };
  }
  if (clean.startsWith('~') || clean.includes('\\') || CONTROL.test(clean) || clean.endsWith('/')) {
    return OUTSIDE;
  }
  const stack: string[] = [];
  for (const segment of clean.split('/')) {
    if (segment === '' || segment === '.') {
      continue;
    }
    if (segment === '..') {
      if (stack.pop() === undefined) {
        return OUTSIDE;
      }
      continue;
    }
    stack.push(segment);
  }
  return stack.length === 0 ? OUTSIDE : { kind: 'relative', path: stack.join('/') };
}
