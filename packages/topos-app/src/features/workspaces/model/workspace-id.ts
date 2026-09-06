/**
 * 系统文件夹对话框给出的是绝对路径，而工作区 id 必须是单段路径
 * （`assertSafePathSegment`：不得含 `/` `\\`）。只取最后一段。
 */
export function workspaceIdFromPath(value: string): string | undefined {
  const trimmed = value.replace(/[\\/]+$/, '');
  const slash = trimmed.lastIndexOf('/');
  const backslash = trimmed.lastIndexOf('\\');
  const cut = Math.max(slash, backslash);
  return safeWorkspaceId((cut === -1 ? trimmed : trimmed.slice(cut + 1)).trim());
}

/**
 * 命名框里的字就是目录名，也是 core 的 workspaceId。
 * 不合法就不要交出去——core 的 `assertSafePathSegment` 会当场拒。
 */
export function workspaceIdFromName(value: string): string | undefined {
  return safeWorkspaceId(value.trim());
}

function safeWorkspaceId(id: string): string | undefined {
  if (id === '' || id === '.' || id === '..') {
    return undefined;
  }
  if (id.includes('/') || id.includes('\\') || id.includes('\0')) {
    return undefined;
  }
  return id;
}
