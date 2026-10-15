import { expect, it } from 'vitest';
import { toolIdentityOf } from '@/shared/lib/agent-identity.js';

it('工具身份只信已封存的展示描述，不解析不透明命名约定', () => {
  for (const name of [
    'conversation_read',
    'agent_list_participants',
    'agent_post_message',
    'agent_handoff',
  ]) {
    const presentation = { ...toolIdentityOf(name), title: toolIdentityOf(name).label };
    expect(toolIdentityOf(`opaque__conversation__${name}`, presentation)).toEqual(
      toolIdentityOf(name),
    );
    expect(toolIdentityOf(`opaque__conversation__${name}`)).not.toEqual(toolIdentityOf(name));
    expect(toolIdentityOf(`opaque__other_provider__${name}`)).not.toEqual(toolIdentityOf(name));
  }
});
