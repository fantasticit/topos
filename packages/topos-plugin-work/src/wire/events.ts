/**
 * 工作项插件在线上发的全部事件类型。**只在本文件拼一次**，生产侧（运行时）与消费侧
 * （界面经 `@topos/plugin-work/wire` 引）读的是同一个常量。
 *
 * 一律走插件命名空间 `plugin.<pluginKey>.<local>`（contract `pluginEventType`，
 * design §15 / §23.3）：内核不认识它们，按扩展帧原样转发；owner 由平台从类型里解析，
 * 载荷里自报的身份一律不算。
 */
import { pluginEventType } from '@topos/plugin-contract';

/** 插件身份。与 `package.json` 的 `name` 逐字相同（`test/wire/entry.test.ts` 核对）。 */
export const WORK_PLUGIN_ID = '@topos/plugin-work';

/** 工作项树的增量同步（含基线）。 */
export const WORK_DELTA_EVENT = pluginEventType(WORK_PLUGIN_ID, 'delta');
/** 当前推进到哪一项。 */
export const WORK_FOCUS_EVENT = pluginEventType(WORK_PLUGIN_ID, 'focus');
/** 每步注入的工作项视图（会话事件，内联封存模型投影）。 */
export const WORK_INJECTED_EVENT = pluginEventType(WORK_PLUGIN_ID, 'injected');
/** 转录里那张「任务列表」清单卡（键控描述符，键 `run:<运行标识>`）。 */
export const WORK_CARD_EVENT = pluginEventType(WORK_PLUGIN_ID, 'card');
/** 活动面板里每一项的那一行（键控描述符，`placement: 'activity'`，键 `item:<工作项标识>`）。 */
export const WORK_ACTIVITY_EVENT = pluginEventType(WORK_PLUGIN_ID, 'activity');
/** 吸收 `work_update / waive / query` 工具卡的那张展示卡（会话事件，封存描述符）。 */
export const WORK_TOOL_CARD_EVENT = pluginEventType(WORK_PLUGIN_ID, 'tool-card');
/** 后台作业收场时转录里那张卡。 */
export const WORK_JOB_SETTLED_EVENT = pluginEventType(WORK_PLUGIN_ID, 'job-settled');
