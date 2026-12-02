import { copy, samples, screens } from './catalog.mjs';

const { document, location, matchMedia } = globalThis;

const params = new URLSearchParams(location.search);
const screen = params.get('screen') ?? screens[0][0];
const dark = params.get('theme') === 'dark';
document.documentElement.dataset.scheme = dark ? 'dark' : 'light';
const strings = new Map([...copy, ...samples].map(([id, value]) => [id, value]));
const escape = (value) =>
  String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
const raw = (id, values = {}) =>
  strings.get(id).replace(/\{(\w+)\}/g, (_, key) => values[key] ?? `{${key}}`);
const t = (id, values) => `<span data-copy="${id}">${escape(raw(id, values))}</span>`;
const svg = (path) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
const down = svg('m6 9 6 6 6-6');
const check = svg('m5 12 4 4 10-10');
const shield = svg('M12 3 3 7v5c0 5 9 9 9 9s9-4 9-9V7l-9-4Z');
const plus = svg('M12 5v14M5 12h14');
const arrow = svg('m7 10 5-5 5 5M12 5v14');
const close = svg('m6 6 12 12M6 18 18 6');
const warning = svg('m12 3 10 18H2L12 3ZM12 9v5M12 17v1');
const packageJson = await fetch(
  '../../../../packages/topos-plugin-external-agent/package.json',
).then((response) => response.json());
function findIcons(value) {
  if (!value || typeof value !== 'object') {
    return undefined;
  }
  if (value.brandIcons) {
    return value.brandIcons;
  }
  for (const child of Object.values(value)) {
    const result = findIcons(child);
    if (result) {
      return result;
    }
  }
}
const icons = findIcons(packageJson);
function engine(id = 'codex') {
  const icon = icons.find((entry) => entry.id === id);
  return `<img class="engine" src="${dark ? (icon.darkSrc ?? icon.src) : icon.src}" alt="" />`;
}
function button(id, className = '', values = {}) {
  return `<button class="${className}">${t(id, values)}</button>`;
}
const bar = (percent, source = 'OpenAI') =>
  `<div class="bar" role="meter" aria-label="${escape(raw('C91', { source, percent }))}" aria-valuenow="${percent}" aria-valuemin="0" aria-valuemax="100"><span style="--remaining:${percent}%"></span></div>`;
function sourceRow(sourceId, percent, modelId, engineId, selected = false) {
  return `<h3>${t(sourceId)} ${t('C07', { percent })}</h3>${bar(percent, raw(sourceId))}
  <button class="model-row" aria-pressed="${selected}" aria-label="${escape(raw('C90', { model: raw(modelId), engine: engineId === 'codex' ? raw('C01') : raw('C02') }))}">
  <span class="name">${t(modelId)}</span>${engine(engineId)}<span class="engine-label">${t(engineId === 'codex' ? 'C01' : 'C02')}</span>${selected ? check : ''}</button>`;
}
function modelMenu(handoff = false) {
  return `<section class="menu" data-element="E01"><input aria-label="${raw('F12')}" placeholder="${raw('F12')}">
  <div class="filters">${button('F13')}${button('F14')}${button('F15')}</div>
  ${sourceRow('C03', 64, 'C05', 'codex', !handoff)}${sourceRow('C04', 79, 'C06', 'claude', handoff)}
  ${handoff ? `<button class="model-row">${t('C61')}</button>` : ''}
  <footer>${button('F16')}</footer></section>`;
}
function permissionMenu(confirm = false) {
  const rows = [
    ['C08', 'C09'],
    ['C10', 'C11'],
    ['C13', 'C14'],
    ['C15', 'C16'],
  ];
  return `<section class="menu permission" data-element="E05">${rows.map(([name, description], index) => `<button class="choice" aria-pressed="${index === 1}"><strong>${t(name)}</strong><span>${index === 1 ? `${t('C12')} ${check}` : ''}</span><small>${t(description)}</small></button>`).join('')}
  ${confirm ? `<div class="confirm"><h3>${t('C54')}</h3><p>${t('C55')}</p>${button('C56', 'primary')}${button('C57')}</div>` : `<p class="note">${t('C17')}</p>`}</section>`;
}
function approval() {
  return `<section class="request" data-element="E07"><header><strong>${shield} ${t('C18')} · ${t('C01')}</strong><span class="muted">${t('C19')}</span></header>
  <h2>${t('C23')}</h2><p class="reason">${t('C20')}</p><p class="muted">${t('C24')}</p>
  <p>${t('C21')}</p><pre tabindex="0" aria-label="${raw('C92')}">${t('F22')}</pre><p>${t('C22', { directory: raw('F20') })}</p>
  <div class="buttons">${button('C25', 'primary')}${button('C26', 'secondary')}${button('C27')}</div></section>`;
}
function quota() {
  return `<section class="menu quota" data-element="E12"><h2>${t('C35')}</h2>
  ${[
    ['C03', 64, '3天'],
    ['C04', 79, '5天'],
  ]
    .map(
      ([source, percent, duration]) =>
        `<div class="quota-item"><h3>${t(source)} ${t('C07', { percent })}</h3>${bar(percent, raw(source))}<p class="note">${t('C36', { duration })}</p></div>`,
    )
    .join('')}
  <p class="note">${t('C38')}</p><p class="note">${t('C37', { time: '11:30' })}</p><footer>${button('F27')}</footer></section>`;
}
function failure() {
  const data = {
    's06-missing': ['C39', 'C40', 'C41', 'C42'],
    's07-version': ['C44', 'C45', 'C46', 'C42'],
    's08-grant': ['C47', 'C48', 'C49', 'C50'],
    's09-login': ['C51', 'C52', 'C53', 'C42'],
  }[screen];
  if (!data) {
    return '';
  }
  const values = { engine: raw('C01'), current: '0.150.0', minimum: '0.160.0' };
  return `<section class="request" data-element="E15"><h2 class="alert-title">${warning}${t(data[0], values)}</h2><p>${t(data[1], values)}</p><p class="muted">${t(data[2])}</p><div class="buttons">${button(data[3], 'primary')}${button('C43')}</div></section>`;
}
function live() {
  return `<section class="tasks" data-element="E14"><div class="task-head"><strong>${t('F11')}</strong><span class="muted">${t('F26', { shown: 1, total: 2 })}</span></div>
  <div class="task">${t('F09')}<span>${t('C01')}</span></div><div class="task">${t('F10')}<span>${t('C01')} · ${t('C29')}</span></div></section>
  <div class="action"><span>${t('C28', { command: raw('F21') })}</span><span class="status">${t('C29')}</span></div>
  <section class="evidence" data-element="E09"><div class="evidence-head">${t('C30')}<span>${t('C31')}</span></div><pre tabindex="0">${t('F23')}</pre>${button('C32')}</section>`;
}
function inputMenu() {
  return `<section class="menu"><button class="choice"><strong>${t('F25')} · ${t('C62')}</strong><small>${t('C63')}</small></button></section>`;
}
function handoff() {
  return `<section class="request" data-element="E19"><h2>${t('C58', { engine: raw('C02') })}</h2><p>${t('C59')}</p>${button('C60')}</section>`;
}
const menuOpen = [
  's01-models',
  's02-permissions',
  's05-quota',
  's10-full-access',
  's11-handoff',
  's12-input',
].includes(screen);
const failed = ['s06-missing', 's07-version', 's08-grant', 's09-login'].includes(screen);
const isLive = screen === 's04-output';
const brand = `../../../../packages/topos-app/src/assets/meyli/logos/meyli-lockup-${dark ? 'cream' : 'forest'}.svg`;
const title = screens.find(([id]) => id === screen)?.[1];
const motion = matchMedia('(prefers-reduced-motion: reduce)').matches ? '减少动态效果' : '标准';
document.querySelector('#draft').innerHTML = `
<div class="design-note">设计初稿 · ${screen.toUpperCase()} · v1 · 2026-12-01 · 全部待批 · ${motion} · 含模拟数据</div>
<div class="shell"><aside class="sidebar"><img class="brand" src="${brand}" alt="${raw('C61')}">
${button('F01')}${button('F02')}${button('F03')}<p class="muted small">${t('F05')}</p><p class="muted small">${t('F20')}</p>${button('F06', 'selected')}<div class="spacer"></div>${button('F04')}</aside>
<main class="workspace"><header class="session-head"><span class="identity" data-element="E13">${engine()} ${t('C01')}</span><span class="muted small">${t('F06')}</span></header>
<div class="stage"><article class="transcript"><div class="user">${t('F07')}</div><p class="answer">${t('F08')}</p>${isLive ? live() : ''}</article>
<div class="dock">${screen === 's03-approval' ? approval() : ''}${failure()}${screen === 's11-handoff' ? handoff() : ''}
${screen === 's01-models' ? modelMenu() : ''}${screen === 's11-handoff' ? modelMenu(true) : ''}${screen === 's02-permissions' ? permissionMenu() : ''}${screen === 's10-full-access' ? permissionMenu(true) : ''}${screen === 's05-quota' ? quota() : ''}${screen === 's12-input' ? inputMenu() : ''}
<section class="composer">${screen === 's12-input' ? `<div class="attachment">${t('F24')}<span class="muted">${t('C65')}</span><button aria-label="${raw('C64', { name: raw('F24') })}">${close}</button></div>` : ''}
<textarea aria-label="${raw('F17')}" placeholder="${raw('F17')}"></textarea><div class="toolbar"><button aria-label="${raw('F19')}">${plus}</button>
<button data-element="E04" aria-expanded="${screen === 's01-models'}">${engine()}${t('C05')}${down}</button>
<button aria-label="${raw('C89', { level: raw('C10') })}" aria-expanded="${['s02-permissions', 's10-full-access'].includes(screen)}">${shield}${t('C10')}${down}</button>
<button class="submit primary" ${failed ? 'disabled' : ''} aria-label="${raw(isLive ? 'C33' : 'F18')}">${isLive ? t('C33') : arrow}</button></div></section>
<div class="quota-footer">${menuOpen ? '' : `<button data-element="E11" aria-label="${raw('C93')}">${t('C34', { source: raw('C03'), percent: 64 })}</button>`}</div>
</div></div></main></div>`;
document.title = `${title} · 设计初稿 · 待批`;
await document.fonts.ready;
globalThis.draftReady = true;
