import { TeamBoard } from '@/features/conversation/ui/activity/TeamBoard.js';
import {
  ExpertGrid,
  SkillCatalog,
  WorkflowGrid,
} from '@/features/skill-catalog/ui/AssetCatalog.js';

import { BOARD, EXPERTS, MEMBER_ROWS, SKILLS, WORKFLOWS } from './fixtures.js';
import type { Section } from './pane.js';

/** 连接器面板那几个页签里的卡片。它们不在转录里，但同属一套卡片语言。 */
export function panelSections(): readonly Section[] {
  return [
    {
      no: '13',
      id: 'experts',
      title: '专家卡（连接器面板 · 专家页签）',
      note: (
        <>
          <b>内置专家各有中文名、图标与色调</b>（`agent-identity.ts`），中文名下面仍露出标识——
          那是写配置、去搜时用的那个词。用户自己写的（末张 <code>sre-oncall</code>）认不出，
          于是原样显示标识、按名字定色、给一个通用机器人。描述压成三行。
        </>
      ),
      stages: [{ node: <ExpertGrid items={EXPERTS} onOpen={() => undefined} /> }],
    },
    {
      no: '14',
      id: 'skills',
      title: '技能卡 + 精选条',
      note: (
        <>
          顶部精选条只收<b>有描述</b>的那些，最多四张，「换一批」按偏移轮转。下方是全量网格，
          描述压成两行；没写描述的那张只剩名字。
        </>
      ),
      stages: [{ node: <SkillCatalog items={SKILLS} onOpen={() => undefined} /> }],
    },
    {
      no: '15',
      id: 'workflow-grid',
      title: '流程卡（面板）',
      note: (
        <>
          <code>workflow.list</code> 扫目录（坏模板也要列出来），因此只有名字、没有描述——借的是
          同一个网格。
        </>
      ),
      stages: [{ node: <WorkflowGrid items={WORKFLOWS} onOpen={() => undefined} /> }],
    },
    {
      no: '17',
      id: 'teamboard',
      title: '团队黑板（TeamBoard）',
      note: (
        <>
          <b>转录里的一张卡</b>，派出成员那一刻就在。上面一段是人（谁在跑、干什么、跑砸没有），
          下面是他们陆续收场时留在黑板上的结论账。还在跑的那几位左边带一条自己的色带。
        </>
      ),
      stages: [{ node: <TeamBoard rows={MEMBER_ROWS} board={BOARD} /> }],
    },
  ];
}
