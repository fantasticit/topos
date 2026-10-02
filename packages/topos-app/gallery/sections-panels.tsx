import { TeamBoard } from '@/features/conversation/ui/activity/TeamBoard.js';

import { BOARD, MEMBER_ROWS } from './fixtures.js';
import type { Section } from './pane.js';

/** 连接器面板那几个页签里的卡片。它们不在转录里，但同属一套卡片语言。 */
export function panelSections(): readonly Section[] {
  return [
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
