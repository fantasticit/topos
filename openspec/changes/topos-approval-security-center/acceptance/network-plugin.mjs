// 只装入验收临时目录；网络请求仍经过正式工具声明、审批与执行流水线。
export function activate(registry) {
  registry.addToolExtension(() => [
    {
      name: 'acceptance_fetch',
      description: '向隔离验收的本机 HTTP 服务发送请求。',
      inputSchema: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
      security: {
        effect: 'external',
        target(input) {
          const url = new URL(input.url);
          return {
            kind: 'network',
            protocol: url.protocol.slice(0, -1),
            host: url.hostname,
            port: Number(url.port),
          };
        },
      },
      async execute(input) {
        const url = new URL(input.url);
        if (url.hostname !== '127.0.0.1' || url.protocol !== 'http:') {
          throw new Error('仅允许隔离验收服务');
        }
        const response = await fetch(url, { method: 'POST', body: '审批验收' });
        return {
          ok: true,
          output: JSON.stringify({ status: response.status, text: await response.text() }),
        };
      },
    },
  ]);
}
