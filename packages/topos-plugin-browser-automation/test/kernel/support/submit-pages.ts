/**
 * 敏感提交判定的集成用例用到的页面。每张表单的提交都被页面自己拦下（不真的跳走），并把
 * 「哪张表单被提交了」写成可见文字 `submitted:<名字>`；按钮被点到也写一句 `clicked:<名字>`。
 * 这样不读输入框的值也能知道页面有没有收到点击或提交。
 */
const page = (title: string, body: string) =>
  `<!doctype html><meta charset="utf-8"><title>${title}</title>${body}
<p id="out"></p>
<script>
const out = document.getElementById('out');
for (const form of document.forms) {
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    out.textContent += ' submitted:' + form.id;
  });
}
</script>`;

const PAGES: Readonly<Record<string, string>> = {
  /** 登录表单，外加一个与它无关的链接。 */
  '/login': page(
    'Login',
    `<form id="login">
<label>User <input name="user"></label>
<label>Password <input type="password" name="pw"></label>
<button>Sign in</button>
</form>
<a href="/next">Help</a>`,
  ),
  '/pay': page(
    'Pay',
    `<form id="pay">
<label>Card number <input autocomplete="cc-number"></label>
<button>Pay now</button>
</form>`,
  ),
  /** 只有验证码字段的表单：不算敏感提交。 */
  '/otp': page(
    'Verify',
    `<form id="otp">
<label>Code <input autocomplete="one-time-code"></label>
<button>Verify</button>
</form>`,
  ),
  /** 没有表单：密码框与按钮都不在表单里，按钮靠脚本提交。 */
  '/formless': page(
    'Formless',
    `<label>Password <input type="password"></label>
<button id="go">Sign in</button>
<script>
document.getElementById('go').onclick = () => {
  document.getElementById('out').textContent += ' clicked:formless';
};
</script>`,
  ),
  /** 密码框在开放的影子树里，影子树的宿主在表单里。 */
  '/shadow': page(
    'Shadow',
    `<form id="shadow">
<label>User <input name="user"></label>
<secret-box></secret-box>
<button>Sign in</button>
</form>
<script>
const host = document.querySelector('secret-box');
host.attachShadow({ mode: 'open' }).innerHTML =
  '<label>Password <input type="password"></label>';
</script>`,
  ),
  /** 密码框与提交按钮都在表单元素之外，靠 \`form\` 属性归到表单；另有一个不归任何表单的按钮。 */
  '/form-attr': page(
    'Form attribute',
    `<form id="attr"></form>
<label>Password <input type="password" form="attr"></label>
<button form="attr">Sign in</button>
<button type="button">Other</button>`,
  ),
  /**
   * 起初只有用户名；测试拨动服务端的开关后，页面脚本往表单里加一个密码框，并显示 `ready`。
   * 页面轮询开关，不靠计时。
   */
  '/late': page(
    'Late',
    `<form id="late">
<label>User <input name="user"></label>
<button>Continue</button>
</form>
<p id="ready"></p>
<script>
const timer = setInterval(async () => {
  if ((await (await fetch('/flag')).text()) !== 'on') {
    return;
  }
  clearInterval(timer);
  const label = document.createElement('label');
  label.innerHTML = 'Password <input type="password">';
  document.getElementById('late').prepend(label);
  document.getElementById('ready').textContent = 'ready';
}, 100);
</script>`,
  ),
};

/** 路径对应的页面；不是这几张页面的路径没有。 */
export function submitPageOf(path: string): string | undefined {
  return PAGES[path];
}
