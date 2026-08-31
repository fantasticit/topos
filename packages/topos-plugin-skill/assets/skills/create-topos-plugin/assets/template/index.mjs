export const owner = 'topos-plugin-echo';

const echo = {
  name: 'echo',
  description: '原样返回提供的文字，不读取文件、不修改状态。',
  inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
  async execute(input) {
    if (typeof input?.text !== 'string') {
      return { ok: false, code: 'invalid-input', output: '请提供字符串类型的 text。' };
    }
    return { ok: true, output: input.text };
  },
};

export function activate(registry) {
  registry.addCapability({
    id: 'echo',
    label: '文字回显',
    description: '检查文字工具与界面连接。',
    requires: [],
  });
  registry.addToolExtension(() => [echo]);
  registry.addControlMethod({
    name: 'status',
    catalog: 'echo-status',
    run: () => ({ ready: true }),
  });
}
