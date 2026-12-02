import { createContext, useContext } from 'react';
import type { PluginSessionIdentity } from '@topos/plugin-contract';
export const SessionIdentityContext = createContext<PluginSessionIdentity | undefined>(undefined);
export const useSessionIdentity = () => useContext(SessionIdentityContext);

export const MessageReplyContext = createContext<((text: string) => void) | undefined>(undefined);
