import type { AppState } from '@/app/composition/app-state.js';
import { type TranscriptState } from '@/features/conversation/model/index.js';
import { type LaunchpadAsset } from '@/features/skill-catalog/model/index.js';
import { type LibraryRow } from '@/platform/host/contracts/artifact-listings.js';
import { type ListedModel } from '@/platform/host/contracts/model-listings.js';
import { type ListedWorkspace } from '@/platform/host/contracts/workspace-listings.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import type { buildPayload } from '@/shared/lib/slash.js';

export interface AppProps {
  readonly assets?: readonly LaunchpadAsset[];
  readonly workspaces?: readonly ListedWorkspace[];
  readonly models?: readonly ListedModel[];
  readonly currentModelId?: string | null;
  readonly library?: readonly LibraryRow[];
  readonly onRetrieve?: (id: string) => Promise<{ mediaType: string; bytes: string } | undefined>;
  readonly transcript?: TranscriptState;
  readonly onSend?: (payload: ReturnType<typeof buildPayload>) => void;
  readonly initial?: AppState;
  readonly bridge?: HostBridge;
}
