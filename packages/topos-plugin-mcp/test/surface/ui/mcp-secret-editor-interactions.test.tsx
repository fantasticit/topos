// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { secretDraftsOf, type McpSecretDraft } from '@/surface/model/mcp-secret-draft.js';
import { McpSecretEditor } from '@/surface/ui/mcp-secret-editor.js';

afterEach(cleanup);

describe('MCP 凭据字段交互', () => {
  it('新凭据可以修改名称和值，并可在保存前移除', () => {
    const onChange = vi.fn();
    const draft: McpSecretDraft = {
      id: 'new:0',
      name: '',
      operation: 'replace',
      source: 'literal',
      value: '',
      existing: false,
    };
    render(<McpSecretEditor drafts={[draft]} onChange={onChange} />);

    fireEvent.change(document.querySelector('[data-mcp-new-secret-name]')!, {
      target: { value: 'TOKEN' },
    });
    fireEvent.change(document.querySelector('[data-mcp-new-secret-value]')!, {
      target: { value: 'secret-value' },
    });
    fireEvent.click(document.querySelector('button[aria-label^="移除新凭据字段"]')!);

    expect(onChange).toHaveBeenNthCalledWith(1, [{ ...draft, name: 'TOKEN' }]);
    expect(onChange).toHaveBeenNthCalledWith(2, [{ ...draft, value: 'secret-value' }]);
    expect(onChange).toHaveBeenNthCalledWith(3, []);
  });

  it('已有凭据可以切换更新方式和值来源', () => {
    const onChange = vi.fn();
    const existing = secretDraftsOf({
      TOKEN: { configured: true, source: 'stored' },
    })[0]!;
    const view = render(<McpSecretEditor drafts={[existing]} onChange={onChange} />);

    fireEvent.mouseDown(view.getByLabelText('凭据字段「TOKEN」的更新方式'));
    fireEvent.click(document.querySelector('.ant-select-item-option[title="替换"]')!);
    expect(onChange).toHaveBeenLastCalledWith([{ ...existing, operation: 'replace' }]);

    const replacing = { ...existing, operation: 'replace' as const };
    view.rerender(<McpSecretEditor drafts={[replacing]} onChange={onChange} />);
    fireEvent.mouseDown(view.getByLabelText('凭据字段「TOKEN」的值来源'));
    fireEvent.click(document.querySelector('.ant-select-item-option[title="环境变量"]')!);
    expect(onChange).toHaveBeenLastCalledWith([{ ...replacing, source: 'env', value: '' }]);
  });
});
