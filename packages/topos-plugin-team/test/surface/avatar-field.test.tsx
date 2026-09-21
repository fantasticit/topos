// @vitest-environment jsdom
/**
 * **两张表单共用的那枚头像控件**（`topos-agent-identity` D4 / D6）。
 *
 * 这里守的是控件自己的四条行为：交出去的字节是什么、哪两道即时闸拦得住、宿主拒收时
 * 那句话有没有被原样摆出来、以及「移除」什么时候才在场。表单那一侧（三格写不写进
 * 档案）在 `agent-identity-form.test.tsx`。
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AgentAvatarProvider } from '@topos/ui/agent.js';

import { AvatarField } from '@/surface/AvatarField.js';

afterEach(cleanup);

/** 一张 `size` 字节的假图。字节内容无所谓，`type` 与 `size` 才是被判的那两格。 */
function fileOf(size: number, type = 'image/png'): File {
  return new File([new Uint8Array(size).fill(7)], 'face.png', { type });
}

/** 四个字节的 PNG：base64 恰好是 `AQIDBA==`，于是"交上去的是什么"断得死。 */
function knownFile(): File {
  return new File([new Uint8Array([1, 2, 3, 4])], 'face.png', { type: 'image/png' });
}

function pickerOf(): HTMLInputElement {
  return screen.getByLabelText('选择头像文件') as HTMLInputElement;
}

/**
 * 绕开 `accept` 直接把一份文件塞进选择器。
 *
 * **`accept` 只是文件对话框的初始筛选，不是约束**：系统对话框里切到「所有文件」照样
 * 选得出一张 gif。`userEvent.upload` 会照 `accept` 先滤一道，于是"三种格式之外"那一道
 * 闸用它根本触发不到——而真实用户触发得到。
 */
function forcePick(file: File): void {
  const input = pickerOf();
  Object.defineProperty(input, 'files', { configurable: true, value: [file] });
  fireEvent.change(input);
}

describe('头像控件', () => {
  it('没设过头像时不摆「移除」，设过了才摆', () => {
    const onUpload = vi.fn(async () => 'avatars/a.png');
    const { rerender } = render(
      <AvatarField name="后端架构师" identity="a" onUpload={onUpload} onChange={vi.fn()}>
        <span />
      </AvatarField>,
    );

    expect(screen.queryByRole('button', { name: '移除' })).toBeNull();

    rerender(
      <AvatarField
        name="后端架构师"
        identity="a"
        avatar="avatars/a.png"
        onUpload={onUpload}
        onChange={vi.fn()}
      >
        <span />
      </AvatarField>,
    );

    expect(screen.getByRole('button', { name: '移除' })).not.toBeNull();
  });

  it('选中一张图后，交给上传的是它的类型与 base64，回来的路径交给调用方', async () => {
    const user = userEvent.setup();
    const onUpload = vi.fn(async () => 'avatars/a.png');
    const onChange = vi.fn();
    render(
      <AvatarField name="后端架构师" identity="backend" onUpload={onUpload} onChange={onChange}>
        <span />
      </AvatarField>,
    );

    await user.upload(pickerOf(), knownFile());

    await waitFor(() =>
      expect(onUpload).toHaveBeenCalledWith('backend', {
        mediaType: 'image/png',
        bytes: 'AQIDBA==',
      }),
    );
    await waitFor(() => expect(onChange).toHaveBeenCalledWith('avatars/a.png'));
    // 传完这一格画的是那张图，不再是首字——否则用户无从确认自己传的是哪一张。
    await waitFor(() =>
      expect(document.querySelector('[data-avatar-state]')?.getAttribute('data-avatar-state')).toBe(
        'image',
      ),
    );
  });

  /**
   * **界面这一道只是即时反馈，真正的约束在宿主**（D4）。它先拦住的意义是：
   * 一张 8 MB 的图不必先 base64 再走一趟控制面才被告知太大。
   */
  it('超过 512 KB 的图不往宿主发，并把原因说出来', async () => {
    const user = userEvent.setup();
    const onUpload = vi.fn(async () => 'avatars/a.png');
    render(
      <AvatarField name="后端架构师" identity="backend" onUpload={onUpload} onChange={vi.fn()}>
        <span />
      </AvatarField>,
    );

    await user.upload(pickerOf(), fileOf(512 * 1024 + 1));

    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('512 KB'));
    expect(onUpload).not.toHaveBeenCalled();
  });

  it('三种格式之外的文件不往宿主发', async () => {
    const onUpload = vi.fn(async () => 'avatars/a.png');
    render(
      <AvatarField name="后端架构师" identity="backend" onUpload={onUpload} onChange={vi.fn()}>
        <span />
      </AvatarField>,
    );

    forcePick(fileOf(64, 'image/gif'));

    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('WebP'));
    expect(onUpload).not.toHaveBeenCalled();
  });

  /**
   * **宿主的原话不翻译、不改写**（`rules/ux-design-principles.md` §5.3）：界面那一道
   * 与宿主那一道判的东西不完全相同，改写一遍的后果是用户照着界面的说法改完仍被拒。
   */
  it('宿主拒收时，把宿主那句话原样摆出来', async () => {
    const user = userEvent.setup();
    const onUpload = vi.fn(async () => {
      throw new Error('头像解码后为 900 KB，超过 512 KB 上限。');
    });
    const onChange = vi.fn();
    render(
      <AvatarField name="后端架构师" identity="backend" onUpload={onUpload} onChange={onChange}>
        <span />
      </AvatarField>,
    );

    await user.upload(pickerOf(), knownFile());

    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toContain(
        '头像解码后为 900 KB，超过 512 KB 上限。',
      ),
    );
    expect(onChange).not.toHaveBeenCalled();
  });

  /**
   * **名称还没填时不发请求**：头像落在以标识命名的那条路径上（D2），而标识是从名称
   * 派生的——先传的后果是一张归属不明的图落进工作区。
   */
  it('还没填名称时不发上传请求', async () => {
    const user = userEvent.setup();
    const onUpload = vi.fn(async () => 'avatars/a.png');
    render(
      <AvatarField name="" identity={undefined} onUpload={onUpload} onChange={vi.fn()}>
        <span />
      </AvatarField>,
    );

    await user.upload(pickerOf(), knownFile());

    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('名称'));
    expect(onUpload).not.toHaveBeenCalled();
  });

  it('「移除」把这一格清回没设过', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <AvatarField
        name="后端架构师"
        identity="backend"
        avatar="avatars/a.png"
        onUpload={vi.fn(async () => 'avatars/a.png')}
        onChange={onChange}
      >
        <span />
      </AvatarField>,
    );

    await user.click(screen.getByRole('button', { name: '移除' }));

    expect(onChange).toHaveBeenCalledWith(undefined);
  });
});

/**
 * **编辑一位已设过头像的 Agent，那张脸不许还是首字母。**
 *
 * 出过一次：`preview` 只在选文件那一下被赋值，`props.avatar` 从头到尾没人读，
 * 于是编辑态下**脸是字母、旁边却摆着「移除」**——两格对同一件事给出相反答案。
 * 旧用例正好踩空：它用 `avatar` 重渲之后只断了「移除」在场，没断那一格画的是什么。
 *
 * 字节走目录那一侧现成的取图路（按专家名查那张表），**不在这里重复一份引用合成规则**
 * ——那条规则只该住在 `summon-catalog.ts` 一处。
 */
it('已经设过头像时，那一格画的是图不是首字母', async () => {
  render(
    <AgentAvatarProvider
      avatars={new Map([['a-expert', { id: 'workspace:w1', path: 'agents/avatars/a.png' }]])}
      source={{ read: async () => ({ mediaType: 'image/png', bytes: 'AQ==' }) }}
    >
      <AvatarField
        name="后端架构师"
        identity="a"
        lookup="a-expert"
        avatar="avatars/a.png"
        onUpload={vi.fn(async () => 'avatars/a.png')}
        onChange={vi.fn()}
      >
        <span />
      </AvatarField>
    </AgentAvatarProvider>,
  );

  await waitFor(() =>
    expect(document.querySelector('[data-avatar-state]')?.getAttribute('data-avatar-state')).toBe(
      'image',
    ),
  );
});
