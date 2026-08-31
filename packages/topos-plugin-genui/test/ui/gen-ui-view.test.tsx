import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { GenUiView } from '@/ui/GenUiView';
import { parseGenUiDocument } from '@/schema';

afterEach(cleanup);

describe('生成式界面键盘提交边界', () => {
  it('折叠区关闭时不能提交其中的动作，展开后才可以操作', async () => {
    const onAction = vi.fn(async () => undefined);
    const document = parseGenUiDocument({
      items: [
        { type: 'textarea', id: 'notes', label: '备注' },
        {
          type: 'accordion',
          title: '高级操作',
          items: [{ type: 'button', label: '提交备注', action: 'send-notes' }],
        },
      ],
    });
    render(<GenUiView document={document} onAction={onAction} />);
    const user = userEvent.setup();
    await user.type(screen.getByRole('textbox'), '备注内容');
    await user.keyboard('{Control>}{Enter}{/Control}');
    expect(onAction).toHaveBeenCalledTimes(0);
    await user.click(screen.getByText('高级操作'));
    await user.click(screen.getByRole('textbox'));
    await user.keyboard('{Control>}{Enter}{/Control}');
    await waitFor(() => expect(onAction).toHaveBeenCalledWith('send-notes', { notes: '备注内容' }));
    expect(onAction).toHaveBeenCalledTimes(1);
  });
  it('同一文档有多个表单时优先提交当前卡片中的操作', async () => {
    const onAction = vi.fn(async () => undefined);
    const document = parseGenUiDocument({
      items: [
        { type: 'card', items: [{ type: 'button', label: '第一项操作', action: 'first' }] },
        {
          type: 'card',
          items: [
            { type: 'input', id: 'topic', label: '主题' },
            { type: 'button', label: '当前操作', action: 'current' },
          ],
        },
      ],
    });
    render(<GenUiView document={document} onAction={onAction} />);
    const user = userEvent.setup();
    await user.type(screen.getByRole('textbox'), '当前内容{Enter}');
    await waitFor(() => expect(onAction).toHaveBeenCalledWith('current', { topic: '当前内容' }));
    expect(onAction).toHaveBeenCalledTimes(1);
  });
  it('测验中的 Enter 只进行本地判分，不触发文档里的模型动作', async () => {
    const onAction = vi.fn(async () => undefined);
    const document = parseGenUiDocument({
      items: [
        {
          type: 'quiz',
          question: '请选择',
          options: [
            { label: '正确项', correct: true },
            { label: '其他项', correct: false },
          ],
        },
        { type: 'button', label: '提交文档', action: 'send' },
      ],
    });
    render(<GenUiView document={document} onAction={onAction} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('radio', { name: '正确项' }));
    await user.keyboard('{Enter}');
    expect(onAction).toHaveBeenCalledTimes(0);
    await user.tab();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('status').getAttribute('data-result')).toBe('correct');
    expect(onAction).toHaveBeenCalledTimes(0);
  });
  it('只提交当前可见页签中的按钮，不触发隐藏页签的首个动作', async () => {
    const onAction = vi.fn(async () => undefined);
    const document = parseGenUiDocument({
      items: [
        {
          type: 'tabs',
          tabs: [
            {
              label: '第一组',
              items: [{ type: 'button', label: '第一项操作', action: 'hidden-action' }],
            },
            {
              label: '第二组',
              items: [
                { type: 'input', id: 'topic', label: '主题' },
                { type: 'button', label: '当前操作', action: 'visible-action' },
              ],
            },
          ],
        },
      ],
    });
    render(<GenUiView document={document} onAction={onAction} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('tab', { name: '第二组' }));
    await user.type(screen.getByRole('textbox'), '当前内容{Enter}');
    await waitFor(() =>
      expect(onAction).toHaveBeenCalledWith('visible-action', { topic: '当前内容' }),
    );
    expect(onAction).toHaveBeenCalledTimes(1);
  });
});

describe('生成式界面交互', () => {
  it('禁用能力或缺少动作接收方时不触发提交', async () => {
    const onAction = vi.fn(async () => undefined);
    const document = parseGenUiDocument({
      items: [
        { type: 'input', id: 'topic', label: '主题', value: '已有内容' },
        { type: 'button', label: '发送', action: 'send' },
      ],
    });
    const view = render(<GenUiView document={document} disabled onAction={onAction} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button'));
    expect((screen.getByRole('textbox') as HTMLInputElement).disabled).toBe(true);
    view.rerender(<GenUiView document={document} />);
    await user.click(screen.getByRole('textbox'));
    await user.keyboard('{Enter}');
    expect((screen.getByRole('button') as HTMLButtonElement).disabled).toBe(true);
    expect(onAction).toHaveBeenCalledTimes(0);
    expect(screen.queryByRole('status')).toBeNull();
  });
  it('输入不能超过服务端允许的长度', async () => {
    const document = parseGenUiDocument({ items: [{ type: 'input', id: 'notes', label: '备注' }] });
    render(<GenUiView document={document} />);
    const user = userEvent.setup();
    const input = screen.getByRole('textbox') as HTMLInputElement;
    await user.click(input);
    await user.paste('x'.repeat(4097));
    expect(input.value.length).toBe(4096);
  });
  it('编辑表单仅更新本地状态，明确提交后才回传值', async () => {
    const onAction = vi.fn(async () => undefined);
    const document = parseGenUiDocument({
      items: [
        { type: 'input', id: 'topic', label: '主题' },
        { type: 'checkbox', id: 'detail', label: '详细说明' },
        { type: 'button', label: '发送选择', action: 'continue' },
      ],
    });
    render(<GenUiView document={document} onAction={onAction} />);
    const user = userEvent.setup();
    await user.type(screen.getByRole('textbox'), '设计方案');
    await user.click(screen.getByRole('checkbox'));
    expect(onAction).toHaveBeenCalledTimes(0);
    await user.click(screen.getByRole('button', { name: '发送选择' }));
    await waitFor(() =>
      expect(onAction).toHaveBeenCalledWith('continue', { topic: '设计方案', detail: true }),
    );
  });
  it('等待真实回执时禁用重复提交，失败后允许重试', async () => {
    let reject: (reason: Error) => void = () => undefined;
    const onAction = vi.fn(
      () =>
        new Promise<void>((_resolve, rejectPromise) => {
          reject = rejectPromise;
        }),
    );
    const document = parseGenUiDocument({
      items: [{ type: 'button', label: '提交', action: 'send' }],
    });
    render(<GenUiView document={document} onAction={onAction} />);
    const user = userEvent.setup();
    const button = screen.getByRole('button');
    await user.dblClick(button);
    expect(onAction).toHaveBeenCalledTimes(1);
    expect((button as HTMLButtonElement).disabled).toBe(true);
    reject(new Error('连接已断开'));
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    await user.click(button);
    expect(onAction).toHaveBeenCalledTimes(2);
  });
  it('同一会话文档重挂载保留输入，其他会话不继承输入', async () => {
    const document = parseGenUiDocument({ items: [{ type: 'input', id: 'topic', label: '主题' }] });
    const user = userEvent.setup();
    const first = render(<GenUiView document={document} stateKey="session-a:form-1" />);
    await user.type(screen.getByRole('textbox'), '保留内容');
    first.unmount();
    const second = render(<GenUiView document={document} stateKey="session-a:form-1" />);
    expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('保留内容');
    second.rerender(<GenUiView document={document} stateKey="session-b:form-1" />);
    expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('');
  });
  it('嵌套表单支持选择、开关、滑块与多行输入的键盘提交', async () => {
    const onAction = vi.fn(async () => undefined);
    const document = parseGenUiDocument({
      items: [
        {
          type: 'card',
          items: [
            { type: 'textarea', id: 'notes', label: '备注' },
            { type: 'select', id: 'choice', label: '选择', options: ['A', 'B'] },
            { type: 'switch', id: 'enabled', label: '启用' },
            { type: 'slider', id: 'count', label: '数量', min: 1, max: 10, value: 3 },
            { type: 'button', label: '发送', action: 'submit' },
          ],
        },
      ],
    });
    render(<GenUiView document={document} onAction={onAction} />);
    const user = userEvent.setup();
    await user.selectOptions(screen.getByRole('combobox'), 'B');
    await user.click(screen.getByRole('switch'));
    await user.type(screen.getByRole('textbox'), '第一行{Enter}第二行');
    expect(onAction).toHaveBeenCalledTimes(0);
    await user.keyboard('{Control>}{Enter}{/Control}');
    await waitFor(() =>
      expect(onAction).toHaveBeenCalledWith('submit', {
        notes: '第一行\n第二行',
        choice: 'B',
        enabled: true,
        count: 3,
      }),
    );
  });
  it('测验本地判分并锁定已提交答案，重置后可以重新作答', async () => {
    const onAction = vi.fn(async () => undefined);
    const document = parseGenUiDocument({
      items: [
        {
          type: 'quiz',
          question: '选择结果',
          options: [
            { label: 'A', correct: false },
            { label: 'B', correct: true },
          ],
        },
      ],
    });
    render(<GenUiView document={document} onAction={onAction} />);
    const user = userEvent.setup();
    const options = screen.getAllByRole('radio') as HTMLInputElement[];
    await user.click(options[1]!);
    await user.click(screen.getByRole('button', { name: '检查答案' }));
    expect(options.map((option) => option.disabled)).toEqual([true, true]);
    expect(screen.getByRole('status').getAttribute('data-result')).toBe('correct');
    expect(onAction).toHaveBeenCalledTimes(0);
    await user.click(screen.getByRole('button', { name: '重新作答' }));
    expect(options.map((option) => option.checked)).toEqual([false, false]);
    expect(options.map((option) => option.disabled)).toEqual([false, false]);
  });
});
