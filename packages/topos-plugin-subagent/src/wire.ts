/**
 * 子代理插件在线上与日志里用的全部类型与键。**只在本文件拼一次**。
 *
 * 一律走插件命名空间 `plugin.<pluginKey>.<local>`（contract `pluginEventType`，design §15 / §23.3）：
 * 内核不认识它们，按扩展帧原样转发；owner 由平台从类型里解析，载荷里自报的身份一律不算。
 */
import { pluginEventType } from '@topos/plugin-node-api';

import { SUBAGENT_PLUGIN_ID } from './session-id.js';

/** 转录里那张子代理卡（键控描述符，键 = 子代理标识；开始与收尾各发一张完整卡）。 */
export const SUBAGENT_CARD_EVENT = pluginEventType(SUBAGENT_PLUGIN_ID, 'card');

/** 结论进父代理上下文的那条会话事件（内联封存模型投影、历史卡、作证与计量）。 */
export const SUBAGENT_REPORT_EVENT = pluginEventType(SUBAGENT_PLUGIN_ID, 'report');

/** 计量键：派出过几次、各派了谁（manifest `declares.metrics` 登记标题）。 */
export const SUBAGENT_DISPATCH_METRIC = 'expert-dispatch';

/** 派出 / 等待两张工具卡的同键吸收卡（封存描述符，不进模型；S-APP-11b）。 */
export const SUBAGENT_TOOL_CARD_EVENT = pluginEventType(SUBAGENT_PLUGIN_ID, 'tool-card');
