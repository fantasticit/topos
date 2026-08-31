import { createContext } from 'react';
import type { UiServicesFactory } from '@topos/ui-extension';

export interface TranscriptPluginContext {
  readonly services?: UiServicesFactory | undefined;
  readonly sessionId?: string | undefined;
  readonly workspaceId?: string | undefined;
}

export const TranscriptExtensionContext = createContext<TranscriptPluginContext>({});
