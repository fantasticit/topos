import type { TeamChoice } from '@/features/skill-catalog/model/slash-picker.js';

/**
 * 选择器里的一项。`builtin` 决定它显示成"包自带"还是这个工作区自己的。
 *
 * **就是 `TeamChoice`，不是照它抄的一份**：清单那一侧读的是同一个形状，两份定义
 * 迟早只改一份，而漂移的形态是"后台明明报了团名，屏幕上还是目录名"。
 */
export type TeamOption = TeamChoice;
