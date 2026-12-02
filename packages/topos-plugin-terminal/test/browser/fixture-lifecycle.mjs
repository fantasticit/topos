/** 服务关闭前排空请求，再等待控制层保存终端退出状态，最后回收临时目录。 */
export function createFixtureLifecycle({ handle, dispose, remove }) {
  const pending = new Set();
  const users = new Set();
  let closing;
  return {
    handle(userId, method, params = {}) {
      if (closing) {
        return Promise.reject(new Error('验收服务正在关闭。'));
      }
      users.add(userId);
      const operation = Promise.resolve().then(() => handle(userId, method, params));
      pending.add(operation);
      void operation.then(
        () => pending.delete(operation),
        () => pending.delete(operation),
      );
      return operation;
    },
    close() {
      closing ??= (async () => {
        await Promise.allSettled([...pending]);
        for (const userId of users) {
          const terminals = await handle(userId, 'terminal.list', {});
          await Promise.all(terminals.map((params) => handle(userId, 'terminal.close', params)));
        }
        await dispose();
        await remove();
      })();
      return closing;
    },
  };
}
