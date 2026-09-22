import queue from '@/features/conversation/ui/queue/composer-queue.module.css';
import palette from '@/features/command-palette/ui/command-palette.module.css';
import images from '@/features/conversation/ui/transcript/image-artifacts.module.css';
import automation from '@topos/plugin-automation/surface/ui/automation-pane.module.css';
import wiki from '@topos/plugin-wiki/surface/ui/wiki-pane.module.css';
import '@/shared/theme/tokens.css';
import '@/shared/theme/native-chrome.css';
import '@/shared/theme/antd-modal.css';

const root = document.getElementById('root') as HTMLElement;
const samples = [
  ['transcript', '主对话正文', ''],
  ['page', '页面正文', ''],
  ['queue', '对话排队列表', queue.list],
  ['automation', '定时任务分类', automation.templateCategories],
  ['wiki', '知识库分类', wiki.groupTabs],
  ['palette', '命令面板筛选', palette.scopes],
  ['images', '图片横向轨道', images.grid],
] as const;

root.style.cssText =
  'display:grid;grid-template-columns:repeat(2, minmax(0, 1fr));gap:20px;padding:30px;';
for (const [id, label, className] of samples) {
  const frame = document.createElement('section');
  frame.style.cssText = 'min-width:0;padding:14px;border:1px solid hsl(var(--border));';
  const heading = document.createElement('h2');
  heading.textContent = label;
  heading.style.cssText = 'font:16px sans-serif;margin:0 0 10px;color:hsl(var(--foreground));';
  const scroll = document.createElement('div');
  scroll.className = className ?? '';
  scroll.dataset['scrollProbe'] = id;
  if (id === 'transcript') {
    scroll.dataset['primaryScrollRegion'] = 'true';
  }
  scroll.tabIndex = 0;
  scroll.style.cssText = 'display:block;width:100%;height:100px;overflow:auto;';
  const content = document.createElement('div');
  content.style.cssText =
    'width:680px;height:260px;padding:10px;background:hsl(var(--card));color:hsl(var(--foreground));';
  content.textContent = '这一块可在两个方向滚动，滚动条由同一平台规则决定。';
  scroll.append(content);
  frame.append(heading, scroll);
  root.append(frame);
}

const modal = document.createElement('div');
modal.className = 'ant-modal-root';
modal.innerHTML =
  '<div class="ant-modal-wrap"><div class="ant-modal"><div><div class="ant-modal-body" data-scroll-probe="modal" style="height:100px;overflow:auto"><div style="width:680px;height:260px">弹窗正文</div></div></div></div></div>';
root.append(modal);
