import type { ToposHost } from '../host.js';
import { stopLarkSetup } from './lark-cli/rpc.js';
import { stopMeetingSetup } from './tencent-meeting/rpc.js';

/** 关闭宿主时收回尚未完成的连接器授权。 */
export function stopConnectorSetups(host: ToposHost): void {
  stopLarkSetup(host);
  stopMeetingSetup(host);
}
