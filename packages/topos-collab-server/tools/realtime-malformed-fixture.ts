import { startCollaborationServer } from '../src/http/server.js';
import { createCollaborationStore } from '../src/store/collaboration-store.js';

const store = createCollaborationStore(':memory:');
store.createAccount('owner@localhost', 'long-secret-owner');
const server = await startCollaborationServer(store, { port: 0 });
process.stdout.write(`${server.url}\n`);
process.on('SIGTERM', () => {
  void server.close().then(() => store.close());
});
