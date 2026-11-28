import { describe, expect, it } from 'vitest';
import { sessionIdentityOf } from '@/index.js';
describe('通用会话身份公开契约', () => {
  it('保留有效名称、图像与贡献界面输入', () => {
    const identity = {
      name: '资料助理',
      avatar: 'data:image/png;base64,YQ==',
      settings: {
        pluginId: '@fixture/owner',
        surfaceId: 'profile',
        title: '资料设置',
        input: { instanceId: 'one' },
      },
    };
    expect(sessionIdentityOf(identity)).toEqual(identity);
  });
  it.each([
    null,
    {},
    { name: '' },
    { name: '甲', avatar: 'javascript:alert(1)' },
    { name: '甲', settings: { pluginId: '@fixture/owner', surfaceId: 'profile' } },
  ])('拒绝无效身份：%o', (value) => {
    expect(sessionIdentityOf(value)).toBeUndefined();
  });
});
