import type { SurfaceReferenceFile, SurfaceReferenceFilesHint } from '@topos/ui/surface.js';

import { composerFilesOf } from '@/features/conversation/index.js';
import type { LibraryRow } from '@/platform/host/contracts/artifact-listings.js';
import type { WorkspaceFilesPort } from '@/features/workspaces/application/index.js';
import { unreferenceableCount } from '@/features/workspaces/model/index.js';

interface SurfaceReferenceFilesProps {
  readonly referenceFiles: readonly SurfaceReferenceFile[];
  readonly referenceFilesHint?: SurfaceReferenceFilesHint | undefined;
  readonly onOpenReferenceFiles?: (() => void) | undefined;
}

/** 给插件页面与主任务输入区提供同一份文件候选和状态。 */
export function surfaceReferenceFilesOf(input: {
  readonly workspaceFiles: WorkspaceFilesPort | undefined;
  readonly library: readonly LibraryRow[];
  readonly sessionId: string | null;
}): SurfaceReferenceFilesProps {
  const port = input.workspaceFiles;
  const referenceFiles = composerFilesOf({
    workspaceFiles: port?.files ?? [],
    library: input.library,
    sessionId: input.sessionId,
  });
  if (port === undefined) {
    return { referenceFiles };
  }
  return {
    referenceFiles,
    referenceFilesHint: {
      status: port.status,
      truncated: port.truncated,
      unreferenceable: unreferenceableCount(port.files),
    },
    onOpenReferenceFiles: port.onOpen,
  };
}
