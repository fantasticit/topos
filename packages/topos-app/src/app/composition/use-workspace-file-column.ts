import { useEffect, useMemo, useRef, useState } from 'react';

import type { AttachmentPreviewPort } from '@/features/conversation/index.js';
import { createWorkspaceAttachmentPreview } from './workspace-attachment-preview.js';
import type { AppState } from '@/app/composition/app-state.js';
import { createWorkspaceLocalReferences } from '@/app/composition/workspace-local-references.js';
import {
  createWorkspaceBrowserPort,
  locateWorkspaceFile,
  revealWorkspace,
} from '@/features/workspaces/data/index.js';
import type { WorkspaceFileOpenRequest } from '@/features/workspaces/model/index.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import { useStableCallback } from '@/shared/lib/use-stable-callback.js';
import { appMessage } from '@/shared/ui/app-statics.js';
import type { LocalReferenceResolver } from '@/shared/ui/LocalReferenceProvider.js';

export function useWorkspaceFileColumn(state: AppState, bridge: HostBridge | undefined) {
  const [scope, setScope] = useState<{ workspaceId: string; sessionId: string } | null>(null);
  const [request, setRequest] = useState<WorkspaceFileOpenRequest | undefined>(undefined);
  const seq = useRef(0);
  const browser = useMemo(
    () => (bridge ? createWorkspaceBrowserPort(bridge) : undefined),
    [bridge],
  );
  const isOpen =
    state.route === 'transcript' &&
    state.workspaceId !== null &&
    state.currentSessionId !== null &&
    scope?.workspaceId === state.workspaceId &&
    scope.sessionId === state.currentSessionId;
  const workspaceId = state.workspaceId;
  const onRevealWorkspace =
    bridge && workspaceId ? () => revealWorkspace(bridge, workspaceId) : undefined;

  useEffect(() => {
    if (
      scope !== null &&
      (state.route !== 'transcript' ||
        scope.workspaceId !== state.workspaceId ||
        scope.sessionId !== state.currentSessionId)
    ) {
      setScope(null);
      setRequest(undefined);
    }
  }, [scope, state.route, state.currentSessionId, state.workspaceId]);
  const close = () => {
    setScope(null);
    setRequest(undefined);
  };
  /** 不带路径：只打开文件栏；带路径：打开并预览它（正文里的文件链接，design.md D4）。 */
  const open = (path?: string) => {
    if (state.workspaceId && state.currentSessionId) {
      setScope({ workspaceId: state.workspaceId, sessionId: state.currentSessionId });
      if (path !== undefined) {
        seq.current += 1;
        setRequest({ path, seq: seq.current });
      }
    }
  };
  const openFile = useStableCallback((path: string) => open(path));
  /*
   * 正文里的本地引用解析器（design.md D2）。身份只随工作区与连接变：转录是 `memo` 过的，
   * 每帧换一个解析器等于每帧重画整份转录；打开动作经身份恒定的 `openFile` 转发到最新的 `open`。
   */
  const references = useMemo<LocalReferenceResolver | undefined>(
    () =>
      bridge && workspaceId
        ? createWorkspaceLocalReferences({
            workspaceId,
            locate: (id, absolute) => locateWorkspaceFile(bridge, id, absolute),
            openFile,
            notify: (reason) => void appMessage().warning(reason),
          })
        : undefined,
    [bridge, workspaceId, openFile],
  );
  const canOpenAttachment = state.route === 'transcript' && state.currentSessionId !== null;
  const attachmentPreview = useMemo<AttachmentPreviewPort | undefined>(
    () =>
      browser && workspaceId
        ? createWorkspaceAttachmentPreview(
            browser,
            workspaceId,
            canOpenAttachment ? openFile : undefined,
          )
        : undefined,
    [browser, workspaceId, canOpenAttachment, openFile],
  );
  return {
    attachmentPreviewProps: attachmentPreview === undefined ? {} : { attachmentPreview },
    open,
    close,
    references,
    toggle: () => {
      if (isOpen) {
        close();
        return;
      }
      open();
    },
    files:
      isOpen && workspaceId
        ? {
            browser,
            workspaceId,
            onClose: close,
            onRevealWorkspace,
            request,
          }
        : undefined,
  };
}
