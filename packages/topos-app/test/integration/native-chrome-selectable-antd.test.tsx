/**
 * **`native-chrome-selectable-wire.test.ts` 是文本审计，查的是"源码里写没写这个属性"。
 * 这一份补它查不到的那一半：写了，antd 真的会把它转发到 DOM 上吗？**
 *
 * 全仓大多数 `data-selectable` 落点是原生 `<div>` / `<p>` / `<pre>`，源码里写了就一定
 * 出现在 DOM 上，文本审计足够。但 `AppTranscript.tsx` 的 `NoticeRow`、`SkillInstaller.tsx`
 * 的两处摘要与结果、`AppLibrary.tsx` 与 `RequestCard.tsx` 的正文回显，中间隔着 antd 的
 * `Alert` 与 `Typography.Paragraph`——它们内部会 `pickAttrs` / `omit` 再铺到根节点上。
 * 今天这一步是透传的（每次改动前都手动验证过一遍），但那是**一次性验证，不是守卫**：
 * antd 升级一次改了转发规则，这份文本审计会一直绿，DOM 上却什么都没有。
 *
 * 因此这里不测真实组件（那需要拼 `GuiRow` / `Pick` / `Outcome` 一类的协议 fixture，
 * 与"antd 转不转发"这件事本身无关），直接渲染这两个 antd 组件本身、配上产线在用的
 * 那套 props 组合，断言 `data-selectable` 落到了 DOM 上。
 */
import { cleanup, render } from '@testing-library/react';
import { Alert, Typography } from 'antd';
import { afterEach, describe, expect, it } from 'vitest';

afterEach(cleanup);

describe('antd 组件把 data-selectable 转发到了 DOM 上', () => {
  it('Alert（NoticeRow 的错误分支、SkillInstaller 的安装结果走的就是它）', () => {
    render(<Alert type="error" showIcon title="出错了" description="详情" data-selectable />);

    expect(document.querySelector('[data-selectable]')).not.toBeNull();
  });

  it('Typography.Paragraph（AppLibrary 的文本预览、RequestCard 的回答回显走的就是它）', () => {
    render(
      <Typography.Paragraph data-selectable data-probe-only-in-this-test="">
        正文
      </Typography.Paragraph>,
    );

    const el = document.querySelector('[data-probe-only-in-this-test]');
    expect(el?.hasAttribute('data-selectable')).toBe(true);
  });
});
