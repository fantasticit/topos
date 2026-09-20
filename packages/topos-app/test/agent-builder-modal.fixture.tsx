/**
 * **两张创建表单的弹窗，挂在一张真页面上。**
 *
 * 它只为一件事存在：让「滚的是弹窗正文，标题与动作条钉住」在**真浏览器里量得到**
 * （`topos-agent-modal-builders` D4）。jsdom 没有布局，`.ant-modal-body` 有没有真的
 * 出滚动条、标题会不会跟着滚走，在那儿一个字也断不出来。
 *
 * 本批刚踩过同形的一次：`.ant-tabs-content-holder` 这个类在这一版 antd 的 DOM 里
 * 根本不存在，规则打在空气上——CSS 不报错、用例也断不到，用户直接撞见页面不能滚。
 * **组件库的内部类名只能去真实 DOM 里核。**
 *
 * 不连后台服务：那几个端口现造。
 */
import { createRoot } from 'react-dom/client';

import { CollaborationPane } from '@topos/plugin-team/surface/CollaborationPane.js';
import type { CollaborationService } from '@topos/plugin-team/surface/model.js';
import '@/shared/theme/antd-button.css';
import '@/shared/theme/antd-modal.css';
import '@/shared/theme/tokens.css';
import 'antd/dist/reset.css';

const service: CollaborationService = {
  listAgents: async () => [],
  saveAgent: async () => undefined,
  removeAgent: async () => undefined,
  probeRemote: async () => ({ name: 'Remote', endpoint: 'https://127.0.0.1/a2a' }),
  saveTeam: async () => undefined,
  readTeam: async (_workspace: string, name: string) => ({
    name,
    displayName: name,
    description: '协作目标',
    charter: '协作目标',
    leader: 'topos-coordinator',
    members: [],
  }),
  removeTeam: async () => undefined,
  uploadAgentAvatar: async () => 'avatars/x.png',
  uploadTeamAvatar: async () => 'avatar.png',
};

/** 候选名单长一点：组建小队那张表要比一屏高，才量得到"谁在滚"。 */
const experts = Array.from({ length: 24 }, (_, index) => ({
  id: `agent-${String(index)}`,
  displayName: `成员${String(index)}`,
  description: '按工作项参与协作',
}));

createRoot(document.getElementById('root') as HTMLElement).render(
  <div style={{ height: '100vh' }}>
    <CollaborationPane
      service={service}
      workspaceId="w1"
      experts={experts}
      teams={[{ id: 'squad', displayName: '小队甲', members: ['agent-0'] }]}
    />
  </div>,
);
