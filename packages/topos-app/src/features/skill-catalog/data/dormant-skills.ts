import { dormantOf, type DormantSkills } from '@/features/skill-catalog/model/dormant-skills.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import { callPluginControl } from '@/platform/host/plugin-control.js';

/**
 * **`count` 取名字的条数，不取应答里那个 `count`。**
 *
 * 宿主两样都报，而句子里那个数与「跳过去能看到什么」必须是同一批东西——各取各的话，
 * 界面会说「另有 3 个」却一个名字都列不出来，且不报错。
 */
export async function readDormantSkills(bridge: HostBridge): Promise<DormantSkills> {
  return dormantOf(await callPluginControl(bridge, 'skill.dormant'));
}
