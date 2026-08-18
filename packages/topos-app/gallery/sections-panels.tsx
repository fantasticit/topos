import { ExpertGrid, SkillCatalog, WorkflowGrid } from '@/AssetCatalog.js';
import { PluginPane } from '@/PluginPane.js';
import { TeamBoard } from '@/TeamBoard.js';

import { BOARD, DISPATCHED, EXPERTS, PLUGINS, SKILLS, WORKFLOWS } from './fixtures.js';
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
      no: '16',
      id: 'plugins',
      title: '插件卡',
      note: (
        <>
          启用之前先审计：点「启用」→ 看它声明要什么 → 才真启用。清单读不出来的那一条仍然列着
          （看不见就修不动），但<b>不给启用入口</b>。
        </>
      ),
      stages: [
        {
          node: (
            <PluginPane
              plugins={PLUGINS}
              onAudit={() => Promise.resolve(undefined)}
              onSetEnabled={() => undefined}
            />
          ),
        },
      ],
    },
    {
      no: '17',
      id: 'teamboard',
      title: '团队黑板（TeamBoard）',
      note: (
        <>
          上面一段是<b>人</b>（谁在飞、干什么、回来没有），下面是结论账。名字与颜色跟专家身份走，
          还在飞的那几位左边带一条自己的色带。
        </>
      ),
      stages: [{ node: <TeamBoard board={BOARD} experts={DISPATCHED} /> }],
    },
  ];
}
