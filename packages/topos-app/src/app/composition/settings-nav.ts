import { BRAND_NAME } from '@/shared/lib/brand.js';

/**
 * 设置弹窗左侧那份导航的**唯一真相来源**：有哪几格、每一格叫什么、它归在哪一组、
 * 组与组之间谁在前。
 *
 * 从前这三件事分散在两处：一个 `availablePanes` 数组定顺序，一句写死的
 * `item === 'security'` 在渲染时插一行组标题。于是左侧只有第二组有标题，上面那七项
 * 挤成一条长清单——其中「已归档任务」根本不是一项设置，它是**内容**，却和「外观」
 * 「快捷键」并排。分组表把顺序与归属合成一件事：**加一格必须先回答它属于哪一组**，
 * 答不上来的那一格会被 `settings-nav` 的用例当场挡下（漏进任何一组即从导航消失）。
 */

export type SettingsPane =
  | 'agent-conversation'
  | 'assistants'
  | 'appearance'
  | 'pet'
  | 'shortcuts'
  | 'model'
  | 'user'
  | 'profile'
  | 'archived'
  | 'diagnostics'
  | 'memory'
  | 'security';

export type SettingsGroupId =
  'assistants' | 'preferences' | 'model-memory' | 'archived' | 'data-security';

export interface SettingsNavGroup {
  readonly id: SettingsGroupId;
  readonly title: string;
  readonly panes: readonly SettingsPane[];
}

/** 每一格的标题。**一处定义**：导航按钮与右侧表头各写一遍必然漂移。 */
export const PANE_TITLES: Readonly<Record<SettingsPane, string>> = {
  'agent-conversation': 'Agent 对话',
  assistants: '助理',
  appearance: '外观',
  pet: '桌面宠物',
  shortcuts: '快捷键',
  model: '模型',
  user: '通用',
  profile: '使用概览',
  archived: '已归档任务',
  diagnostics: '诊断',
  memory: '记忆',
  security: '安全中心',
};

export const PANE_DESCRIPTIONS: Readonly<Record<SettingsPane, string>> = {
  'agent-conversation': '上下文发送、自动摘要与会话续接',
  assistants: '连接消息通道，在微信或飞书中交办任务',
  appearance: '主题、字体与界面密度',
  pet: `控制${BRAND_NAME}是否陪伴在输入框旁`,
  shortcuts: '全局操作与输入方式',
  model: '模型档案与默认模型',
  user: '后台运行、通知与称呼',
  profile: '本机任务与用量统计',
  archived: '恢复已归档的任务，或彻底删除它的对话记录',
  diagnostics: '环境、运行与故障检查',
  memory: '长期记忆与工作偏好',
  security: '审批规则、运行防护与审计日志',
};

/**
 * 五组，按它们在左侧从上到下的先后。
 *
 * 分组的判据是**用户来这里要办的是哪一类事**，不是实现上谁挨着谁：
 *
 * - **工作方式**：管理长期存在的助理及其对话与通道。
 * - **偏好设置**：改完立刻改变自己这台机器上的使用方式。
 * - **模型与记忆**：决定助理凭什么这样工作——用哪个模型、记住了什么。
 * - **数据与安全**：本机数据与运行的记录——用量、审批与审计、故障自检。
 * - **已归档**：从视野里收起来、但没有删掉的东西，来这里找回。
 *   目前只有任务一类；将来的已归档会话、已归档文件进同一组，不再各自另立一组。
 *
 * **「已归档」排在最后**：五组里只有它是"平时不去、要找东西才去"的一组，其余四组都是
 * 配置与记录。把它夹在中间，会把「模型与记忆」和「数据与安全」这两组配置项劈开。
 */
export const SETTINGS_NAV: readonly SettingsNavGroup[] = [
  { id: 'assistants', title: '工作方式', panes: ['assistants', 'agent-conversation'] },
  { id: 'preferences', title: '偏好设置', panes: ['user', 'appearance', 'pet', 'shortcuts'] },
  { id: 'model-memory', title: '模型与记忆', panes: ['model', 'memory'] },
  { id: 'data-security', title: '数据与安全', panes: ['profile', 'security', 'diagnostics'] },
  { id: 'archived', title: '已归档', panes: ['archived'] },
];

/**
 * 把「这一刻摆得出来的那几格」摊成左侧的分组。
 *
 * **顺序只由 `SETTINGS_NAV` 说了算**：调用方给的是一个集合，它自己的先后不作数——
 * 两处各定一次顺序，迟早对不上。**整组一格都不剩时连组标题一起收起来**，
 * 否则用户会看到一个下面什么都没有的标题。
 */
export function settingsNavOf(available: readonly SettingsPane[]): readonly SettingsNavGroup[] {
  return SETTINGS_NAV.map((group) => ({
    ...group,
    panes: group.panes.filter((pane) => available.includes(pane)),
  })).filter((group) => group.panes.length > 0);
}
