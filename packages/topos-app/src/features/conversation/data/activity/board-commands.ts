import { asBoard } from '@/features/conversation/data/activity/board-parse.js';
import type { TeamBoardData } from '@/features/conversation/model/activity/team-board-data.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

/**
 * 读一块黑板。**失败往上抛，不吞成一块空板**——理由与上面的 `listTeamOptions` 一字
 * 不差：一次失败与"板上还没有话"在屏幕上同形，而两者的下一步完全不同。
 *
 * 吞掉的代价实测过：增量那一支拿一块空板与自己合并，结果是"板一个字没变"，而调用方
 * 据此以为这条触发器已经消费干净——那位成员的结论从此再也拉不回来，全链路零报错。
 * 该怎么收场（重试、退回空板、还是把话摆到屏幕上）是调用方的事，这一层只负责说实话。
 */
export async function readTeamBoard(
  bridge: HostBridge,
  query: { team: string; workspaceId?: string; topic?: string; sinceSeq?: number },
): Promise<TeamBoardData> {
  return asBoard(
    await bridge.call('plugin.call', {
      pluginId: '@topos/plugin-team',
      method: 'team.blackboard.read',
      params: {
        team: query.team,
        ...(query.workspaceId === undefined ? {} : { workspaceId: query.workspaceId }),
        ...(query.topic === undefined ? {} : { topic: query.topic }),
        ...(query.sinceSeq === undefined ? {} : { sinceSeq: query.sinceSeq }),
      },
    }),
  );
}
