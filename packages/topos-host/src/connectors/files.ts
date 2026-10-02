import { readFile, stat } from 'node:fs/promises';

import { resolveWithinWorkspace } from '@topos/core';
import {
  outboundAttachments,
  outboundFileRefs,
  type ConnectorAttachment,
  type ConnectorMediaKind,
} from '@topos/plugin-assistant-channels';

import type { ToposHost } from '../host.js';

export const connectorFileRefs = outboundFileRefs;

export async function connectorAttachments(
  host: ToposHost,
  workspaceId: string,
  refs: readonly string[],
  supported: readonly ConnectorMediaKind[],
): Promise<readonly ConnectorAttachment[]> {
  const workspace = await host.workspaceOf(workspaceId);
  return outboundAttachments(
    {
      resolveFile: async (_workspaceId, ref) =>
        resolveWithinWorkspace(workspace.scope.root, ref, host.process.pathResolver),
      statFile: async (file) => {
        const info = await stat(file);
        return { file: info.isFile(), bytes: info.size };
      },
      readFile,
      storeBlob: (content) => host.process.blobs.put(content),
    },
    workspaceId,
    refs,
    supported,
  );
}
