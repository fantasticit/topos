// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { AgentAvatarProvider } from '@topos/ui/agent.js';
import { afterEach, expect, it } from 'vitest';

import { AgentFace } from '@/surface/AgentBadge.js';
import { AvatarField } from '@/surface/AvatarField.js';

afterEach(cleanup);

const avatars = new Map([
  ['has-face', { id: 'workspace:w1', path: 'agents/avatars/has-face.png' }],
]);

function mount(node: React.ReactNode) {
  return render(
    <AgentAvatarProvider
      avatars={avatars}
      source={{ read: async () => ({ mediaType: 'image/png', bytes: '' }) }}
    >
      {node}
    </AgentAvatarProvider>,
  );
}

/**
 * **自己传过的头像压过品牌标志。**
 *
 * `AgentFace` 此前是「有 provider 就画品牌标志」，一句话拦在最前面。那条规则当初是对的
 * ——它挡的是**按标识确定性生成的**那张脸，那张脸永远存在、与这一位毫无关系，
 * 让它盖住 Claude Code 的标志只会让人认不出这是什么（理由写在那个组件上）。
 *
 * 但用户**自己传上来的**那张不是生成的，它是这一位的身份；而「跑在哪个运行时」
 * 这件事屏幕上另有徽标在说。所以判定要分三档而不是两档：
 * 自设头像 → 品牌标志 → 生成头像。
 *
 * 判的是**画出来的是哪一档**（`data-face`），不是长什么样。
 */
it('传过头像的那一位画自己的脸，不画品牌标志', () => {
  const { container } = mount(
    <AgentFace id="has-face" name="后端架构师" runtime="local-cli" provider="claude" />,
  );

  expect(container.querySelector('[data-face="brand"]')).toBeNull();
  expect(container.querySelector('[data-face="avatar"]')).toBeInstanceOf(HTMLElement);
});

/*
 * 没传头像的那一位仍旧画品牌标志——这一条守的是上面那条改动**没有把原先的裁决推翻**。
 * 少了它，一个「永远不画品牌」的实现照样能过上面那条。
 */
it('没传过头像的那一位仍旧画品牌标志', () => {
  const { container } = mount(
    <AgentFace id="no-face" name="执行者" runtime="local-cli" provider="claude" />,
  );

  expect(container.querySelector('[data-face="brand"]')).toBeInstanceOf(HTMLElement);
  expect(container.querySelector('[data-face="avatar"]')).toBeNull();
});

/**
 * **没设头像时，两屏上的兜底脸必须是同一张。**
 *
 * 表单那一格（`AvatarField`）画的是显示名首字，而目录卡、小队成员串、群聊头顶那一排
 * 走的是 `AgentAvatar`——它的缺省退化是一枚通用图标垫在 tone 色块上。同一位 Agent
 * 因此在两屏上两种脸，而一排长得一样的通用图标根本认不出谁是谁
 * （`topos-agent-identity` D5，初稿 `ux-03-summon-catalog.png` 画的就是字母）。
 *
 * **判据是两处对拍，不是某个字面量**（`topos/no-presentation-assertion`）：
 * 首字怎么取将来还可能改，改了也该两边一起改；两边对不上才是缺陷。
 */
it('没设头像也没有品牌标志时，画的字母与表单那一格逐字相同', () => {
  const name = '后端架构师';
  const face = mount(<AgentFace id="no-face" name={name} />).container;
  const form = render(
    <AvatarField
      name={name}
      identity="no-face"
      onUpload={async () => ''}
      onChange={() => undefined}
    >
      <span />
    </AvatarField>,
  ).container;

  const drawn = face.querySelector('[data-agent-avatar]');
  const typed = form.querySelector('[data-avatar-state="letter"]');
  expect(drawn?.textContent).toBe(typed?.textContent);
  // 空对空也算"相同"，所以再钉一句：那一格真的画了字。
  expect(drawn?.textContent).not.toBe('');
  // 画的是字不是图标：兜底图标那一支渲染的是一枚 svg。
  expect(drawn?.querySelector('svg')).toBeNull();
});

/**
 * **三档仍然各挂 `data-face`，而且值两两不同。**
 *
 * 只给其中一档挂等于给某个状态摆一处别人没有的标记，目录卡那条守卫用例
 * （`agent-identity-card.test.tsx` 的 D5）会当场把它拦下。三档同值同样不行——
 * 那样"处在哪一档"这件事屏幕上就没有任何一处答得出来。
 */
it('自设头像 / 品牌标志 / 字母三档各有各的 data-face', () => {
  const faces = [
    mount(<AgentFace id="has-face" name="设计师" runtime="local-cli" provider="claude" />),
    mount(<AgentFace id="no-face" name="执行者" runtime="local-cli" provider="claude" />),
    mount(<AgentFace id="no-face" name="产品经理" />),
  ].map((view) => view.container.querySelector('[data-face]')?.getAttribute('data-face'));

  expect(faces.filter((one) => one == null)).toHaveLength(0);
  expect(new Set(faces).size).toBe(3);
});
