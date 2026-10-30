import { failWorkspace, HostError } from './errors.js';
import { revokeMediaPreview } from './media-preview.js';
import type { ToposHost } from './host.js';
import { optionalString, requiredString, requiredText } from './json-rpc.js';
import {
  listWorkspaceDirectoryFor,
  locateInWorkspaceFor,
  readWorkspacePreviewFor,
  readWorkspacePreviewRevisionFor,
} from './workspace-browser.js';

function offsetOf(params: Record<string, unknown>): number {
  if (params.offset === undefined) {
    return 0;
  }
  if (typeof params.offset !== 'number') {
    throw new HostError('INVALID_PARAMS', 'offset 必须是数字。', { rpcCode: -32602 });
  }
  return params.offset;
}

export const workspaceBrowserMethods: Record<
  string,
  (host: ToposHost, params: Record<string, unknown>) => Promise<unknown>
> = {
  'workspace.browser.list': (host, params) =>
    listWorkspaceDirectoryFor(
      host,
      optionalString(params, 'workspaceId') ?? host.selectedWorkspaceId ?? failWorkspace(),
      params.path === undefined ? '' : requiredText(params, 'path'),
      offsetOf(params),
    ),
  'workspace.browser.read': (host, params) =>
    readWorkspacePreviewFor(
      host,
      optionalString(params, 'workspaceId') ?? host.selectedWorkspaceId ?? failWorkspace(),
      requiredString(params, 'path'),
      offsetOf(params),
    ),
  'workspace.browser.revision': (host, params) =>
    readWorkspacePreviewRevisionFor(
      host,
      optionalString(params, 'workspaceId') ?? host.selectedWorkspaceId ?? failWorkspace(),
      requiredString(params, 'path'),
    ),
  /** 正文里写成绝对路径的链接：换算成工作区相对路径或拒绝（design.md D3，用户裁决 3）。 */
  'workspace.browser.locate': (host, params) =>
    locateInWorkspaceFor(
      host,
      optionalString(params, 'workspaceId') ?? host.selectedWorkspaceId ?? failWorkspace(),
      requiredString(params, 'path'),
    ),
  'workspace.browser.release': async (host, params) => {
    revokeMediaPreview(host, requiredString(params, 'token'));
    return { released: true };
  },
};
