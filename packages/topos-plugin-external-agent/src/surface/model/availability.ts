import type { Availability } from './types.js';

/** 未检查或认证未知都允许尝试；只有明确不可用的观测才禁止选择。 */
export function unavailableReason(check: Availability | undefined): string | undefined {
  switch (check?.state) {
    case 'incompatible':
      return '需更新';
    case 'permission-required':
      return '需授权';
    case 'check-failed':
      return '检查失败';
    case 'not-installed':
      return '未安装';
    case 'not-authenticated':
      return '需登录';
    default:
      return undefined;
  }
}
