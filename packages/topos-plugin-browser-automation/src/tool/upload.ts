/**
 * 上传在工具层的两件事：把模型给的路径落到工作区内的真实文件，以及审批卡上那句操作说明。
 *
 * 工作区判定只用平台给工具的那一份（`resolveWithinWorkspace`：先按文件系统解析软链再做词法
 * 规整，`..` 与指向外面的软链都逃不出去），插件不自己拼路径。与沙箱档位无关：完全访问下也
 * 只许传工作区里的文件。
 */
import path from 'node:path';
import {
  isScopeError,
  resolveWithinWorkspace,
  WorkspaceBoundaryError,
  type ToolContext,
  type ToolResult,
} from '@topos/core';
import { uploadFileAction } from '../copy.js';
import { browserFailure } from './result.js';

/** 工作区内那个文件的真实绝对路径；不在工作区内、路径写法不对或文件不存在时给失败结果。 */
export async function workspaceFileOf(
  context: ToolContext,
  requested: string,
): Promise<string | ToolResult> {
  let resolved: string;
  try {
    resolved = resolveWithinWorkspace(context.policy.workspaceRoot, requested, context.resolver);
  } catch (error) {
    if (error instanceof WorkspaceBoundaryError) {
      return browserFailure('BROWSER_PATH_OUTSIDE_WORKSPACE');
    }
    if (isScopeError(error)) {
      return browserFailure('BROWSER_INPUT_INVALID', 'path is not a usable file path');
    }
    throw error;
  }
  return (await context.fs.exists(resolved)) ? resolved : browserFailure('BROWSER_FILE_NOT_FOUND');
}

/** 审批卡上的操作说明：只带路径末段的文件名，目录不上卡。 */
export function uploadActionOf(requested: string): string {
  return uploadFileAction(path.basename(requested));
}
