import * as feishu from '@topos/connector-feishu';
import * as notion from '@topos/connector-notion';
import * as meeting from '@topos/connector-tencent-meeting';
import * as canva from '@topos/connector-canva';
/** 组合根的发行装配清单；添加提供方仅修改此处与包依赖。 */
export const builtinMcpConnectorPlugins = [feishu, notion, meeting, canva];
export const builtinMcpConnectors = builtinMcpConnectorPlugins.map((plugin) => plugin.connector);
