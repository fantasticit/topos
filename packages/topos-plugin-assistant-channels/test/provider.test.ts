import { describe, expect, it } from 'vitest';

import { assertConnectorProvider } from '@/provider.js';
import type { ConnectorProvider } from '@/provider.js';

function provider(): ConnectorProvider {
  const definition = {
    id: 'acme-chat',
    name: 'Acme Chat',
    description: '接收并回复 Acme Chat 消息。',
    auth: 'credentials' as const,
    icon: 'data:image/svg+xml;base64,PHN2Zy8+',
    setup: {
      title: '连接 Acme Chat',
      instructions: '输入应用凭据。',
      credentialFields: [{ key: 'accessToken', label: '访问令牌', secret: true, required: true }],
      senderMode: 'allowlist' as const,
    },
    capabilities: {
      receiveTasks: true,
      reply: true,
      sendProactive: 'supported' as const,
      groups: false,
      media: { inbound: ['image'] as const, outbound: ['image', 'file'] as const },
    },
  };
  return {
    version: '1.0.0',
    definition,
    createAdapter: () => ({ definition }) as never,
  };
}

describe('连接器提供方边界', () => {
  it('接受完整声明', () => {
    expect(() => assertConnectorProvider(provider())).not.toThrow();
  });

  it('在插件装载时拒绝无法安全渲染的认证 schema', () => {
    const invalid = provider();
    const definition = invalid.definition as unknown as {
      setup: {
        credentialFields: { key: string; label: string; secret: boolean; required: boolean }[];
      };
    };
    definition.setup.credentialFields.push({
      key: '../token',
      label: '另一个令牌',
      secret: true,
      required: true,
    });

    expect(() => assertConnectorProvider(invalid)).toThrow();
  });

  it('拒绝远程图标地址，插件图标必须随包内联交付', () => {
    const invalid = provider();
    (invalid.definition as { icon?: string }).icon = 'https://127.0.0.1/icon.svg';

    expect(() => assertConnectorProvider(invalid)).toThrow();
  });

  it('拒绝提供方清单之外的媒体类别', () => {
    const invalid = provider();
    (invalid.definition.capabilities.media as unknown as { inbound: string[] }).inbound = [
      'sticker',
    ];

    expect(() => assertConnectorProvider(invalid)).toThrow();
  });
});
