/**
 * **表头那两个角是方的，而且是从源头方的。**
 *
 * 表格贴着窗口走（外框与外圆角早已去掉，见 `app-library.module.css` 上那段），
 * 唯独顶上两个角还是圆的时，看起来像一张没对齐的贴纸。
 *
 * 源头在 antd 的 `Table.headerBorderRadius` 上：它缺省取 `borderRadiusLG`（本仓是
 * 18px），再由 antd 派生成 `tableRadius`，最后铺进七八条规则——`.ant-table`、
 * 裸 `table`、`.ant-table-header`、`.ant-table-container`、表头首尾两个 `th`……
 * 在样式表里逐条盖等于追着它跑：漏掉一条就在某个列宽下重新露出弧线，而本仓此前
 * 正是漏了裸 `table` 与 `.ant-table-header` 那两条。
 *
 * 所以判据钉在**那一格 token 上，以及它确实被 antd 铺成了那个自定义属性**——
 * 只断 `ThemeConfig` 里有这个字段证明不了它接到了表头上。
 */
import { render } from '@testing-library/react';
import { ConfigProvider, Table } from 'antd';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup } from '@testing-library/react';

import { antdTheme } from '@/shared/theme/antd-theme.js';

afterEach(() => {
  cleanup();
});

function emittedCss(): string {
  return [...document.querySelectorAll('style')].map((one) => one.textContent ?? '').join('\n');
}

describe('表格表头的圆角', () => {
  it('两档配色下，antd 铺出来的表头圆角都是 0', () => {
    for (const scheme of ['light', 'dark'] as const) {
      cleanup();
      render(
        <ConfigProvider theme={antdTheme(scheme)}>
          <Table dataSource={[]} columns={[{ title: '名称', dataIndex: 'name' }]} />
        </ConfigProvider>,
      );

      const declared = /--ant-table-header-border-radius:\s*([^;]+);/u.exec(emittedCss());
      expect(declared?.[1]?.trim()).toBe('0px');
    }
  });

  it('其余面板的大圆角没被顺手拍平——改的只是表头这一格', () => {
    expect(antdTheme('light').token?.borderRadiusLG).toBeGreaterThan(0);
  });
});
