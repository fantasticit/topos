/**
 * 工作区里**单份文件**的破坏性操作：删除与改名。
 *
 * 两件事共用同一套边界——越界路径、目录、符号链接一律拒——所以它们必须住在一个文件里。
 * 分两份写的后果是可预期的：迟早有一份漏掉其中一条，而漏掉的那一份没有任何一处会提醒。
 */
import { lstat, realpath, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import { HostError } from './errors.js';

/** 每一段都必须是普通名字。前端给的是**相对路径**，不是可以随便拼的字符串。 */
function assertSegments(parts: readonly string[]): void {
  if (parts.some((part) => part === '' || part === '.' || part === '..' || /[\\:\0]/.test(part))) {
    throw new HostError('FILE_INVALID_PATH', '文件路径无效。请刷新列表后重试。');
  }
}

/**
 * 把相对路径解析成绝对路径，**一段一段查过去**。
 *
 * 逐段 `lstat` 而不是解析完再查一次：中间任何一段是符号链接，这条路径就已经能指到
 * 工作区外面去了，而只查末端的实现对此一无所知。
 */
async function resolveWorkspaceFile(
  workspaceRoot: string,
  directory: string,
  relative: string,
): Promise<string> {
  const parts = relative.split('/');
  assertSegments(parts);
  let target = await realpath(workspaceRoot);
  const segments = [directory, ...parts];
  for (const [index, segment] of segments.entries()) {
    target = path.join(target, segment);
    const info = await lstat(target);
    const last = index === segments.length - 1;
    if (info.isSymbolicLink() || (last ? !info.isFile() : !info.isDirectory())) {
      throw new HostError(
        'FILE_UNSUPPORTED',
        '该路径不是普通文件或包含符号链接，无法操作。请在文件管理器中检查。',
      );
    }
  }
  return target;
}

/** 删除宿主指定目录下的单个文件；前端不能指定绝对路径或递归删除。 */
export async function deleteWorkspaceFile(
  workspaceRoot: string,
  directory: string,
  relative: string,
  confirmed: unknown,
): Promise<void> {
  if (confirmed !== true) {
    throw new HostError('DELETE_CONFIRMATION_REQUIRED', '尚未确认删除。请确认文件后重试。');
  }
  await unlink(await resolveWorkspaceFile(workspaceRoot, directory, relative));
}

/** 两条路径指着同一个文件系统对象吗？**只改大小写**的改名要靠这一问才放得过去。 */
async function samePath(left: string, right: string): Promise<boolean> {
  try {
    return (await realpath(left)) === (await realpath(right));
  } catch {
    return false;
  }
}

/**
 * 改文件名。**只改最后一段**——目录仍由调用方的约定布局决定。
 *
 * 让输入框写得出 `../` 或 `子目录/名字`，等于把上面那套边界重新开一个口子：解析时
 * 每一段都查过，但拼接时又凭空多出几段没查过的。所以新名字在这里只许是一个名字。
 *
 * 返回**新的相对路径**，好让调用方把选中项挪过去。它自己也算得出来，但同一件事算两遍
 * 就会有一遍算错——尤其是嵌套目录那一档。
 */
export async function renameWorkspaceFile(
  workspaceRoot: string,
  directory: string,
  relative: string,
  name: string,
): Promise<string> {
  const target = await resolveWorkspaceFile(workspaceRoot, directory, relative);
  if (name.includes('/')) {
    throw new HostError('RENAME_INVALID_NAME', '新名称不能包含目录分隔符。请只填写文件名。');
  }
  assertSegments([name]);
  const next = path.join(path.dirname(target), name);
  if (next !== target && !(await samePath(next, target))) {
    const taken = await lstat(next).then(
      () => true,
      () => false,
    );
    if (taken) {
      throw new HostError('RENAME_TARGET_EXISTS', '同名文件已存在。请换一个名称后重试。');
    }
  }
  await rename(target, next);
  return [...relative.split('/').slice(0, -1), name].join('/');
}
