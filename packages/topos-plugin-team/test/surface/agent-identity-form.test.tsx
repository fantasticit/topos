// @vitest-environment jsdom
/**
 * **两张表单上的身份那几格**（`topos-agent-identity` D1 / D6）。
 *
 * 断言全部落在「保存时发出去的那份档案 / 配置」上，不落在控件长什么样：
 * 三格是可选的，**留空与空表都不许交上去**——盘上那份 JSON 里多出几个空键之后，
 * 它们此后每一次往返都在，而"没写过"与"写了又清空"在读的那一侧本来就不该是两件事。
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AgentEditorView } from '@/surface/AgentEditor.js';
import { TeamBuilder } from '@/surface/TeamBuilder.js';
import type { AgentProfile } from '@/agent-profile.js';
import type { CollaborationService, TeamDraft } from '@/surface/model.js';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function serviceOf(over: Partial<CollaborationService> = {}): CollaborationService {
  return {
    listAgents: vi.fn(async () => []),
    saveAgent: vi.fn(async () => undefined),
    removeAgent: vi.fn(async () => undefined),
    probeRemote: vi.fn(async () => ({ name: 'Remote', endpoint: 'https://127.0.0.1/a2a' })),
    saveTeam: vi.fn(async () => undefined),
    readTeam: vi.fn(async (_: string, name: string) => ({
      name,
      displayName: name,
      description: '协作目标',
      charter: '协作目标',
      leader: 'topos-coordinator',
      members: [],
    })),
    removeTeam: vi.fn(async () => undefined),
    ...over,
  };
}

function knownFile(): File {
  return new File([new Uint8Array([1, 2, 3, 4])], 'face.png', { type: 'image/png' });
}

function picker(): HTMLInputElement {
  return screen.getByLabelText('选择头像文件') as HTMLInputElement;
}

function delayFileRead(): () => void {
  let finish = () => undefined;
  class DelayedFileReader {
    result: string | ArrayBuffer | null = null;
    onerror: (() => void) | null = null;
    onload: (() => void) | null = null;

    readAsDataURL(): void {
      finish = () => {
        this.result = 'data:image/png;base64,AQIDBA==';
        this.onload?.();
      };
    }
  }
  vi.stubGlobal('FileReader', DelayedFileReader);
  return () => finish();
}

function renderEditor(service: CollaborationService, initial?: AgentProfile) {
  render(
    <AgentEditorView
      {...(initial === undefined ? {} : { initialProfile: initial })}
      workspaceName="topos"
      profiles={[]}
      workspaceId="w1"
      service={service}
      onSaved={vi.fn()}
      onDone={vi.fn()}
    />,
  );
}

async function fillRequired(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByRole('textbox', { name: '显示名称' }), 'Backend');
  await user.type(screen.getByRole('textbox', { name: '主要职责' }), '设计后端架构');
  await user.type(screen.getByRole('textbox', { name: '行为指令' }), '先读代码再动手');
}

function savedProfile(service: CollaborationService): Record<string, unknown> {
  const calls = (service.saveAgent as unknown as { mock: { calls: unknown[][] } }).mock.calls;
  return calls[0]?.[1] as Record<string, unknown>;
}

/** 第一次保存交上去的那份配置。`vi.fn()` 的入参元组是空的，只能在这里现取。 */
function savedDraft(onSave: unknown): Record<string, unknown> {
  const calls = (onSave as { mock: { calls: unknown[][] } }).mock.calls;
  return calls[0]?.[0] as Record<string, unknown>;
}

describe('自定义 Agent 表单的身份那几格', () => {
  /**
   * **「能力介绍」与「主要职责」在 Agent 这一侧是同一格。** `AgentProfile` 上给用户看
   * 的那一句就是 `description`，宿主保存时把它同时写成专家档案的 `description` 与
   * `displayDescription`（`agent-rpc.ts`）。因此这张表上只有一个描述输入框，
   * 不许再凭空多一格。
   */
  it('三格都没动时，发出去的档案里没有这三个键，也没有第二份描述', async () => {
    const user = userEvent.setup();
    const service = serviceOf();
    renderEditor(service);

    await fillRequired(user);
    await user.click(screen.getByRole('button', { name: '保存 Agent' }));

    await waitFor(() => expect(service.saveAgent).toHaveBeenCalled());
    const profile = savedProfile(service);
    expect(profile.description).toBe('设计后端架构');
    expect('avatar' in profile).toBe(false);
    expect('tags' in profile).toBe(false);
    expect('quickPrompts' in profile).toBe(false);
    expect('displayDescription' in profile).toBe(false);
  });

  it('回填的擅长领域与示例问题原样保存，空行不交上去', async () => {
    const user = userEvent.setup();
    const service = serviceOf();
    renderEditor(service, {
      id: 'backend',
      displayName: 'Backend',
      description: '设计后端架构',
      instructions: '先读代码再动手',
      expert: 'backend',
      tools: ['Read'],
      writable: false,
      tags: ['后端架构', '微服务'],
      quickPrompts: ['帮我评审这次改动'],
      runtime: { kind: 'topos' as const },
    });

    expect(
      (screen.getByRole('textbox', { name: '第 1 条示例问题' }) as HTMLInputElement).value,
    ).toBe('帮我评审这次改动');
    expect(screen.getByTitle('后端架构')).not.toBeNull();

    // 多点出来的那一行一个字都没打——它不是一条示例问题，不许被交上去。
    await user.click(screen.getByRole('button', { name: '添加一条示例问题' }));
    await user.click(screen.getByRole('button', { name: '保存 Agent' }));

    await waitFor(() => expect(service.saveAgent).toHaveBeenCalled());
    const profile = savedProfile(service);
    expect(profile.tags).toEqual(['后端架构', '微服务']);
    expect(profile.quickPrompts).toEqual(['帮我评审这次改动']);
  });

  it('新建时先选头像再改名，保存才按最终标识上传并写进档案', async () => {
    const user = userEvent.setup();
    const service = serviceOf();
    renderEditor(service);

    await fillRequired(user);
    await user.upload(picker(), knownFile());
    const name = screen.getByRole('textbox', { name: '显示名称' });
    await user.clear(name);
    await user.type(name, 'Platform');

    await user.click(screen.getByRole('button', { name: '保存 Agent' }));

    await waitFor(() => expect(service.saveAgent).toHaveBeenCalled());
    expect(service.saveAgent).toHaveBeenCalledWith(
      'w1',
      expect.objectContaining({ id: 'platform' }),
      { mediaType: 'image/png', bytes: 'AQIDBA==' },
    );
  });

  it('保存时头像上传失败会保留草稿，重试仍上传同一份字节', async () => {
    const user = userEvent.setup();
    const save = vi.fn().mockRejectedValueOnce(new Error('保存失败')).mockResolvedValue(undefined);
    const service = serviceOf({ saveAgent: save });
    renderEditor(service);

    await fillRequired(user);
    await user.upload(picker(), knownFile());
    await user.click(screen.getByRole('button', { name: '保存 Agent' }));

    await waitFor(() => expect(screen.getByRole('alert')).not.toBeNull());
    await user.click(screen.getByRole('button', { name: '保存 Agent' }));

    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(save.mock.calls[1]?.[2]).toEqual({ mediaType: 'image/png', bytes: 'AQIDBA==' });
  });

  it('编辑既有 Agent 时选择头像不会提前落盘，保存时才随配置一起提交', async () => {
    const user = userEvent.setup();
    const service = serviceOf();
    renderEditor(service, {
      id: 'old-id',
      displayName: 'Backend',
      description: '设计后端架构',
      instructions: '先读代码再动手',
      expert: 'old-id',
      tools: ['Read'],
      writable: false,
      runtime: { kind: 'topos' as const },
    });

    await user.upload(picker(), knownFile());
    expect(service.saveAgent).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: '保存 Agent' }));

    await waitFor(() =>
      expect(service.saveAgent).toHaveBeenCalledWith(
        'w1',
        expect.objectContaining({ id: 'old-id' }),
        { mediaType: 'image/png', bytes: 'AQIDBA==' },
      ),
    );
  });

  it('头像仍在读取时不能提前保存，读取完成后保存带上同一份字节', async () => {
    const user = userEvent.setup();
    const service = serviceOf();
    const finishRead = delayFileRead();
    renderEditor(service);

    await fillRequired(user);
    await user.upload(picker(), knownFile());
    const save = screen.getByRole('button', { name: '保存 Agent' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    await user.click(save);
    expect(service.saveAgent).not.toHaveBeenCalled();

    finishRead();
    await waitFor(() => expect(save.disabled).toBe(false));
    await user.click(save);
    await waitFor(() => expect(service.saveAgent).toHaveBeenCalled());
    expect(service.saveAgent).toHaveBeenCalledWith('w1', expect.any(Object), {
      mediaType: 'image/png',
      bytes: 'AQIDBA==',
    });
  });
});

describe('组建 Agent 小队表单的头像那一段', () => {
  function renderBuilder(over: {
    readonly onSave: (draft: TeamDraft, avatar?: unknown) => Promise<void>;
    readonly avatarEnabled?: boolean | undefined;
  }) {
    render(
      <TeamBuilder
        agents={[{ id: 'topos-coordinator', name: '协调者', canCoordinate: true }]}
        workspaceName="topos"
        onClose={vi.fn()}
        onSave={over.onSave}
        {...(over.avatarEnabled === undefined ? {} : { avatarEnabled: over.avatarEnabled })}
      />,
    );
  }

  it('新建时先选头像再改名，创建时才按最终队名上传并写进配置', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn(async () => undefined);
    renderBuilder({ onSave, avatarEnabled: true });

    await user.type(screen.getByRole('textbox', { name: '名称' }), 'Delivery');
    await user.type(screen.getByRole('textbox', { name: '协作目标' }), '开发与评审');
    await user.upload(picker(), knownFile());
    const name = screen.getByRole('textbox', { name: '名称' });
    await user.clear(name);
    await user.type(name, 'Platform Team');

    await user.click(screen.getByRole('button', { name: '创建小队' }));

    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ name: 'platform-team' }), {
      mediaType: 'image/png',
      bytes: 'AQIDBA==',
    });
  });

  it('没上传头像时，发出去的配置里没有这个键', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn(async () => undefined);
    renderBuilder({ onSave, avatarEnabled: true });

    await user.type(screen.getByRole('textbox', { name: '名称' }), 'Delivery');
    await user.type(screen.getByRole('textbox', { name: '协作目标' }), '开发与评审');
    await user.click(screen.getByRole('button', { name: '创建小队' }));

    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect('avatar' in savedDraft(onSave)).toBe(false);
  });

  it('头像仍在读取时不能提前创建小队', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn(async () => undefined);
    const finishRead = delayFileRead();
    renderBuilder({ onSave, avatarEnabled: true });

    await user.type(screen.getByRole('textbox', { name: '名称' }), 'Delivery');
    await user.type(screen.getByRole('textbox', { name: '协作目标' }), '开发与评审');
    await user.upload(picker(), knownFile());
    const save = screen.getByRole('button', { name: '创建小队' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    await user.click(save);
    expect(onSave).not.toHaveBeenCalled();

    finishRead();
    await waitFor(() => expect(save.disabled).toBe(false));
    await user.click(save);
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(expect.any(Object), {
        mediaType: 'image/png',
        bytes: 'AQIDBA==',
      }),
    );
  });

  /**
   * **接不上上传就不摆那两条链接**（`control/rules/ux-design-principles.md` §5.4）：
   * 摆一个点了没反应的入口比不摆更糟。今天 `CollaborationPane` 还没把它递下来。
   */
  it('宿主没给上传口时不摆头像入口', () => {
    renderBuilder({ onSave: vi.fn(async () => undefined) });

    expect(screen.queryByRole('button', { name: '上传头像' })).toBeNull();
  });
});
