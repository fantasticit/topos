import type { AppState } from '@/app/composition/app-state.js';
import type { TaskWindowTarget } from '@/app/composition/task-window.js';
import type { RuntimeTaskControlPort } from '@/features/conversation/model/index.js';
import { type TranscriptState } from '@/features/conversation/model/index.js';
import type { FileEntry } from '@/features/file-sources/index.js';
import { type LaunchpadAsset } from '@/features/launchpad/model/index.js';
import { type ListedModel } from '@/platform/host/contracts/model-listings.js';
import { type ListedWorkspace } from '@/platform/host/contracts/workspace-listings.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import type { buildPayload } from '@/shared/lib/slash.js';

export interface AppProps {
  readonly taskRuntimeControls?: RuntimeTaskControlPort | undefined;
  readonly assets?: readonly LaunchpadAsset[];
  readonly workspaces?: readonly ListedWorkspace[];
  readonly models?: readonly ListedModel[];
  readonly currentModelId?: string | null;
  /** 无宿主时（预览、用例）本会话的文件；连上宿主后以文件来源为准。 */
  readonly files?: readonly FileEntry[];
  readonly onRetrieve?: (id: string) => Promise<{ mediaType: string; bytes: string } | undefined>;
  readonly transcript?: TranscriptState;
  readonly onSend?: (payload: ReturnType<typeof buildPayload>) => void;
  readonly initial?: AppState;
  readonly bridge?: HostBridge;
  /** 这扇窗口只放这一条任务（U20 任务窗口）；缺省即主窗口。 */
  readonly taskWindow?: TaskWindowTarget | undefined;
}
