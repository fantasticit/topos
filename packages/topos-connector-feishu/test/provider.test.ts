import { expect, it } from 'vitest';
import { connector } from '@/index';

it('旧版应用凭据接入固定使用飞书租户身份并保留凭据', () => {
  const draft = connector.createDraft!({ appId: 'app-123', appSecret: 'secret-123' });
  const resolved = connector.resolve!(
    {
      ...draft,
      enabled: true,
      transport: 'stdio',
      command: 'topos-managed:feishu',
      env: { APP_ID: { source: 'literal', value: 'app-123' } },
    },
    '/tmp/integrations',
    'Topos',
  );
  expect(resolved.transport).toBe('stdio');
  if (resolved.transport === 'stdio') {
    expect(resolved.env).toMatchObject({
      APP_ID: { source: 'literal', value: 'app-123' },
      LARK_TOKEN_MODE: { source: 'literal', value: 'tenant_access_token' },
      LARK_DOMAIN: { source: 'literal', value: 'https://open.feishu.cn' },
    });
  }
});
