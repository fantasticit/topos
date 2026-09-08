import type { McpConnectorProvider, McpConnectorRegistry } from '@topos/plugin-mcp/connectors';
import { openMeetingClient, clearMeetingProfile, meetingProfile } from './client.js';
import { MeetingSetup } from './setup.js';
import { TENCENT_MEETING_ICON } from './icon.js';
export const connector: McpConnectorProvider = {
  definition: {
    id: 'tencent-meeting',
    name: '腾讯会议',
    icon: TENCENT_MEETING_ICON,
    description: '创建、查询和管理会议，查询及管理会议受邀成员。',
    serverIds: ['managed-tencent-meeting'],
    setup: {
      kind: 'flow',
      introduction: '授权后，可在不同任务中使用腾讯会议的会议与受邀成员管理能力。',
      steps: [
        {
          id: 'installing',
          title: '安装组件',
          message: '首次使用需要准备连接器组件，正在校验并安装…',
        },
        {
          id: 'authorizing',
          title: '账号授权',
          message: '请打开腾讯会议官方页面，确认账号与授权范围。',
          actionLabel: '打开腾讯会议授权页面',
        },
        { id: 'checking', title: '检测连接', message: '正在验证账号并检查可用能力…' },
      ],
    },
  },
  commands: ['topos-managed:tencent-meeting'],
  openClient: openMeetingClient,
  createSetup: (root, save) => new MeetingSetup(root, save),
  cleanup: (root, server) => clearMeetingProfile(root, meetingProfile(server)),
};
export function activate(registry: McpConnectorRegistry): void {
  registry.addMcpConnector(connector);
}
