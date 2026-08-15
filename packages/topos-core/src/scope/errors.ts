/**
 * 作用域层的结构化错误。
 *
 * 全部带机器可读的 `code`：边界拒绝要么被上层翻译成协议里的 `BoundaryViolation`，
 * 要么被沙箱阶段用来决定「问用户」还是「直接失败」——靠匹配错误文案做这件事
 * 是在给自己挖坑，文案一改，判定就悄悄失效。
 */

export const SCOPE_ERROR_CODES = [
  /** 路径本身不合法：空串、非绝对路径。 */
  'INVALID_PATH',
  /** 单个路径段不合法：空、`.`、`..`、含分隔符或 NUL。 */
  'INVALID_PATH_SEGMENT',
  /** 软链解析深度超限，通常意味着成环。 */
  'SYMLINK_LOOP',
  /** 解析结果落在工作区边界之外。 */
  'WORKSPACE_BOUNDARY_VIOLATION',
  /** `workspace.json` 无法解析或字段不合法。 */
  'INVALID_WORKSPACE_MANIFEST',
  /** 试图改写会话已确定的 cwd。 */
  'SESSION_CWD_IMMUTABLE',
] as const;

export type ScopeErrorCode = (typeof SCOPE_ERROR_CODES)[number];

export class ScopeError extends Error {
  readonly code: ScopeErrorCode;

  constructor(code: ScopeErrorCode, message: string) {
    super(message);
    this.name = 'ScopeError';
    this.code = code;
  }
}

export interface WorkspaceBoundaryDetails {
  /** 已解析的工作区根（沙箱边界）。 */
  readonly workspaceRoot: string;
  /** 调用方原始给出的路径，原样保留以便排查。 */
  readonly requested: string;
  /** 按文件系统语义解析后的真实落点——拒绝的理由在这里。 */
  readonly resolved: string;
}

export class WorkspaceBoundaryError extends ScopeError {
  readonly workspaceRoot: string;
  readonly requested: string;
  readonly resolved: string;

  constructor(details: WorkspaceBoundaryDetails) {
    super(
      'WORKSPACE_BOUNDARY_VIOLATION',
      `路径 ${details.requested} 实际解析为 ${details.resolved}，越出工作区边界 ${details.workspaceRoot}。`,
    );
    this.name = 'WorkspaceBoundaryError';
    this.workspaceRoot = details.workspaceRoot;
    this.requested = details.requested;
    this.resolved = details.resolved;
  }
}

/** 类型守卫：可选地同时匹配错误码。 */
export function isScopeError(value: unknown, code?: ScopeErrorCode): value is ScopeError {
  if (!(value instanceof ScopeError)) {
    return false;
  }
  return code === undefined || value.code === code;
}
