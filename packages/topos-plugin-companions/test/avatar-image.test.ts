import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { imageParam } from '@/avatar-image.js';
import { createCompanionControl } from '@/control.js';
import { fixture } from '@/../test/fixture.js';
import type { Companion } from '@/types.js';

describe('本机头像数据契约', () => {
  it.each([
    'https://127.0.0.1/avatar.png',
    'preset:unknown',
    'toString',
    '__proto__',
    'data:image/svg+xml;base64,PHN2Zy8+',
    'data:image/png;base64,YWJj',
    `data:image/jpeg;base64,${Buffer.alloc(96001, 255).toString('base64')}`,
  ])('拒绝不支持的图像输入：%s', (avatar) => {
    expect(() => imageParam({ avatar })).toThrow();
  });

  it('创建、重开、资料修改与清除保持同一图像投影，数据归插件所有', async () => {
    const f = fixture();
    const control = createCompanionControl();
    const one = (await control.handle(f.context, 'companions.create', {
      requestId: 'avatar',
      name: '本机助理',
      definitionId: 'role',
      avatar: 'preset:xiaoda',
    })) as Companion;
    const list = () =>
      createCompanionControl().handle(f.context, 'companions.list', {}) as Promise<Companion[]>;
    expect((await list())[0]!.avatar).toMatch(/^data:image\/png;base64,/u);
    const initialize = async (
      _id: string,
      _workspace: string,
      input: { presentation: { identity?: { avatar?: string | undefined } | undefined } },
    ) => {
      expect(input.presentation.identity?.avatar).toBe((await list())[0]!.avatar);
    };
    await control.handle(
      { ...f.context, agent: { ...f.context.agent!, initializeSession: initialize } },
      'companions.ensure-main',
      { id: one.id },
    );
    const image = `data:image/png;base64,${readFileSync(new URL('../assets/meyli-avatar-128.png', import.meta.url)).toString('base64')}`;
    const updated = (await control.handle(f.context, 'companions.update', {
      id: one.id,
      expectedRevision: one.revision,
      requestId: 'upload',
      name: one.name,
      avatar: image,
    })) as Companion;
    expect((await list())[0]!.avatar).toBe(image);
    await control.handle(f.context, 'companions.update', {
      id: one.id,
      expectedRevision: updated.revision,
      requestId: 'clear',
      name: one.name,
      avatar: null,
    });
    expect((await list())[0]!.avatar).toBeUndefined();
    expect(f.values.size).toBe(1);
  });
});
