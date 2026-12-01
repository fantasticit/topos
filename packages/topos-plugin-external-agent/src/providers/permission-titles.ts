import type { ProviderPermissionRequest } from '../ports.js';

/**
 * 执行方申请的动作类别 → 已批准的标题（`specs/engine/boundary.md`「文案批准」）。卡片标题由平台按
 * 类别取；`toolName` 进审计与历史请求行，所以两款引擎都用同一句已批准的标题，不用原生工具名或方法名。
 */
export const APPROVED_PERMISSION_TITLES: Readonly<
  Record<ProviderPermissionRequest['category'], string>
> = {
  command: '执行命令',
  'file-write': '写入文件',
  network: '访问网络',
  tool: '调用工具',
  'command-input': '向运行中的命令发送输入',
};
