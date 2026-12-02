import type { RequestCall } from '@/shared/lib/request-call.js';
import { createContext, useContext, type ReactNode } from 'react';
export interface ScopedRequest {
  session: { ref: { workspaceId: string; sessionId: string } } | undefined;
  call: RequestCall;
  active(): boolean;
}
const Context = createContext<ScopedRequest>({
  session: undefined,
  call: () => Promise.reject(new Error('后台服务尚未连接，请恢复连接后重试。')),
  active: () => false,
});
export function ScopedRequestProvider(props: { value: ScopedRequest; children: ReactNode }) {
  return <Context.Provider value={props.value}>{props.children}</Context.Provider>;
}
export const useScopedRequest = () => useContext(Context);
