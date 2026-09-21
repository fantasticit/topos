import { expect, it } from 'vitest';
import { toolIdentityOf } from '@/shared/lib/agent-identity.js';

it('消息桥接的 MCP 名称保留工具身份，其他服务器的同名工具不冒充平台工具', () => {
  for (const name of [
    'conversation_read',
    'agent_list_participants',
    'agent_post_message',
    'agent_handoff',
  ]) {
    expect(toolIdentityOf(`mcp__topos_conversation__${name}`)).toEqual(toolIdentityOf(name));
    expect(toolIdentityOf(`mcp__other_server__${name}`)).not.toEqual(toolIdentityOf(name));
  }
});
