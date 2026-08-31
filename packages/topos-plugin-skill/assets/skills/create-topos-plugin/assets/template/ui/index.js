export const owner = 'topos-plugin-echo';
const route = `plugin:${owner}:main`;

function mount(container, input, context) {
  const section = document.createElement('section');
  const button = document.createElement('button');
  const output = document.createElement('output');
  button.textContent = '检查连接';
  section.append(button, output);
  container.append(section);
  let active = true;
  const check = async () => {
    try {
      if (context.services.control === undefined) {
        throw new Error('后台尚未连接，请连接后重试。');
      }
      const result = await context.services.control.call(`${owner}.status`);
      if (active) {
        output.textContent = JSON.stringify(result);
      }
    } catch (error) {
      if (active) {
        context.services.feedback?.error(String(error));
      }
    }
  };
  button.addEventListener('click', check);
  const update = (value) => {
    section.dataset.workspaceId = typeof value?.workspaceId === 'string' ? value.workspaceId : '';
  };
  const dispose = () => {
    active = false;
    button.removeEventListener('click', check);
    section.remove();
  };
  context.onDispose?.(dispose);
  update(input);
  return { update, dispose };
}

export function activateUi(registrar) {
  registrar.register('nav.item', {
    id: `${owner}:nav`,
    label: '文字回显',
    route,
    scope: 'root',
    mount: () => undefined,
  });
  registrar.register('panes.route', {
    id: `${owner}:route`,
    key: route,
    title: '文字回显',
    scope: 'root',
    mount,
  });
}
