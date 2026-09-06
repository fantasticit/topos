import { createContext, type ReactNode } from 'react';
import type { InputRequest } from '@topos/core/protocol';
import type { AnswerAction } from '../../model/requests/pending-request.js';

/** 应用层注入配置界面，会话功能只负责应答协议。 */
export type ConfigurationRenderer = (props: {
  readonly request: InputRequest;
  readonly pendingId: string;
  readonly onAction: (action: AnswerAction) => void;
}) => ReactNode;

export const RequestConfigurationContext = createContext<ConfigurationRenderer>(() => undefined);

export function RequestConfigurationProvider(props: {
  readonly render: ConfigurationRenderer;
  readonly children: ReactNode;
}) {
  return (
    <RequestConfigurationContext.Provider value={props.render}>
      {props.children}
    </RequestConfigurationContext.Provider>
  );
}
