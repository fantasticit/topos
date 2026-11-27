/** 预览承载器注入 React 与 antd；不连接运行时、不安装新依赖。 */
function goalFields(context, values) {
  const { React, antd, state } = context;
  const h = React.createElement;
  return h(
    antd.Space,
    { orientation: 'vertical', size: 16, style: { width: '100%' } },
    h('label', { htmlFor: 'goal-objective' }, '持续目标'),
    h(antd.Input.TextArea, {
      id: 'goal-objective',
      value: values.objective,
      rows: 4,
      placeholder: '描述要持续推进的结果',
      onChange: (event) => values.setObjective(event.target.value),
    }),
    state !== 'empty'
      ? h(
          antd.Space,
          { wrap: true },
          h(antd.Tag, null, values.paused ? '已暂停' : '进行中'),
          h('span', null, '已完成 2 轮 · 上限 6 轮'),
        )
      : null,
    h(
      'div',
      null,
      h('label', { htmlFor: 'goal-turns' }, '轮数上限'),
      h(antd.InputNumber, { id: 'goal-turns', min: 1, defaultValue: 6, style: { marginLeft: 16 } }),
    ),
    h(
      'div',
      null,
      h('label', { htmlFor: 'goal-tokens' }, 'Token 上限'),
      h(antd.InputNumber, {
        id: 'goal-tokens',
        min: 1,
        defaultValue: 6000,
        style: { marginLeft: 16 },
      }),
    ),
    h(
      'p',
      { className: 'q1-muted' },
      '普通补充与待确认事项优先处理。达到上限、状态未知或应用重启后暂停，需您明确继续。',
    ),
    state !== 'empty'
      ? h(antd.Progress, { percent: 18, showInfo: false, 'aria-label': '本地样例用量进度' })
      : null,
  );
}
function goalContent(context, values) {
  const { React, antd, state } = context;
  const h = React.createElement;
  if (state === 'loading') {
    return h(antd.Skeleton, { active: true, paragraph: { rows: 3 } });
  }
  if (state === 'error' || state === 'unconnected') {
    return h(antd.Alert, {
      showIcon: true,
      type: state === 'error' ? 'error' : 'info',
      title: state === 'error' ? '未能读取当前目标' : '持续执行能力未就绪',
      description: '请保留当前输入，核对可用模型与任务状态后重试。',
      action: h(
        antd.Button,
        { onClick: () => values.setNotice('已重新载入本地预览，未调用模型。') },
        '重试',
      ),
    });
  }
  return goalFields(context, values);
}
export function createPreview(context) {
  const { React, antd, AppModal, state } = context;
  const h = React.createElement;
  function GoalPreview() {
    const [configured, setConfigured] = React.useState(state !== 'empty');
    const [open, setOpen] = React.useState(true);
    const [paused, setPaused] = React.useState(false);
    const [objective, setObjective] = React.useState(
      state === 'empty' ? '' : '完善交付清单，补齐验证记录；遇到需人工确认的问题时暂停。',
    );
    const [notice, setNotice] = React.useState('');
    const button = (label, onClick, extra = {}) => h(antd.Button, { onClick, ...extra }, label);
    let label = '设置目标';
    if (configured) {
      label = paused ? '继续' : '暂停';
    }
    const chip = !configured
      ? '设置持续目标'
      : {
          empty: '设置持续目标',
          loading: '持续目标 · 正在读取',
          error: '持续目标 · 无法读取',
          unconnected: '持续目标 · 未就绪',
          main: paused ? '持续目标 · 已暂停' : '持续目标 · 进行中',
        }[state];
    return h(
      React.Fragment,
      null,
      button(chip, () => setOpen(true), {
        type: 'text',
      }),
      h(
        AppModal,
        {
          open,
          title: configured ? '当前持续目标' : '设置持续目标',
          width: 520,
          onCancel: () => setOpen(false),
          footer: h(
            antd.Space,
            { wrap: true },
            button('关闭', () => setOpen(false)),
            button(
              '清除目标',
              () => {
                setConfigured(false);
                setObjective('');
                setPaused(true);
                setNotice('已清除本地演示目标，真实运行保持不变。');
              },
              { danger: true },
            ),
            button(
              label,
              () => {
                setConfigured(true);
                setPaused(configured ? !paused : false);
                setNotice('状态仅在本地预览中变化，未创建运行。');
              },
              {
                type: 'primary',
                disabled: (state !== 'main' && state !== 'empty') || !objective.trim(),
              },
            ),
          ),
        },
        goalContent(
          { ...context, state: configured ? state : 'empty' },
          { objective, setObjective, paused, setNotice },
        ),
        h('p', { role: 'status', className: 'q1-muted' }, notice),
      ),
    );
  }
  return h(GoalPreview);
}
