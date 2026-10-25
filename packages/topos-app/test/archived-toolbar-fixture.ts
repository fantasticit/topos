import styles from '@/features/archived/ui/archived-tasks.module.css';
import '@topos/ui/shared/theme/tokens.css';

const root = document.querySelector('#root');
if (root !== null) {
  root.innerHTML = `<main class="${styles.pane}" style="max-width: 1100px; margin: 30px auto; padding: 16px">
    <div class="${styles.tools}" data-archive-tools>
      <input class="${styles.search}" aria-label="搜索" placeholder="搜索已归档任务" />
      <select class="${styles.scope}" aria-label="范围"><option>当前工作区</option></select>
      <span class="${styles.count}">已列出 20 个已归档任务</span>
      <button>全部删除</button>
    </div>
    <div class="${styles.rows}">${Array.from(
      { length: 20 },
      (_, i) =>
        `<div class="${styles.row}" data-row="${i}"><div class="${styles.who}">
        <span class="${styles.name}">已归档任务 ${i}：一段用于检查窄窗口截断行为的较长标题</span>
        <span class="${styles.meta}">归档于 2026 年 10 月 24 日</span></div><button>恢复</button></div>`,
    ).join('')}</div>
  </main>`;
}
