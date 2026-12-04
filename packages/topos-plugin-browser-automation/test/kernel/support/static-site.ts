/**
 * 集成测试用的本机静态站点。同一份服务可以用 127.0.0.1 与 localhost 两个主机名访问，
 * 两者是不同的站点，用来测跨站跳转。
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { submitPageOf } from './submit-pages.js';

const page = (title: string, body: string) =>
  `<!doctype html><meta charset="utf-8"><title>${title}</title>${body}`;

function home(otherSite: string): string {
  return page(
    'Home',
    `<h1>Home page</h1>
<input aria-label="Name" id="name">
<button id="greet">Greet</button>
<select aria-label="Color" id="color"><option value="r">Red</option><option value="g">Green</option></select>
<p id="out"></p><p id="picked"></p><p id="keys"></p>
<a href="/next">Next page</a>
<a href="/popup" target="_blank">New tab</a>
<a href="${otherSite}/next">Other site</a>
<form onsubmit="event.preventDefault()">
<label>Password <input type="password" id="pw" value="s3cret"></label>
<label>Code <input autocomplete="one-time-code" id="otp"></label>
<label>Card <input autocomplete="cc-number" id="card"></label>
</form>
<p id="typed">typed:0</p>
<script>
const $ = (id) => document.getElementById(id);
$('greet').onclick = () => { $('out').textContent = 'Hello, ' + $('name').value; };
$('name').onkeydown = (e) => { if (e.key === 'Enter') { $('keys').textContent = 'entered'; } };
$('color').onchange = () => { $('picked').textContent = 'picked:' + $('color').value; };
let typed = 0;
for (const id of ['pw', 'otp', 'card']) {
  $(id).addEventListener('input', () => { $('typed').textContent = 'typed:' + (++typed); });
}
</script>`,
  );
}

const SHOW_COOKIE = page(
  'Cookies',
  `<p id="jar"></p><script>
document.getElementById('jar').textContent = 'cookies:' + document.cookie;
</script>`,
);

/**
 * 内嵌三个框架的页面：本站一个、`otherSite` 一个、内联文档一个。被嵌的页面加载完与其中的
 * 按钮被点到时都会通知外层页面，外层把通知写成可见文字——不读框架里的内容也能知道发生了什么。
 */
function framed(otherSite: string): string {
  return page(
    'Framed',
    `<h1>Framed page</h1>
<iframe src="/embedded"></iframe>
<iframe src="${otherSite}/embedded"></iframe>
<iframe srcdoc="<button>Inline button</button>"></iframe>
<p id="events"></p>
<script>
addEventListener('message', (event) => {
  document.getElementById('events').textContent += ' ' + event.data;
});
</script>`,
  );
}

/** 被嵌的页面：文字与按钮名都带上自己的主机名，好分清是哪个站点的那一份。 */
function embedded(host: string): string {
  return page(
    'Embedded',
    `<p>embedded:${host}</p><button id="press">Press ${host}</button>
<script>
document.getElementById('press').onclick = () => parent.postMessage('clicked:${host}', '*');
parent.postMessage('loaded:${host}', '*');
</script>`,
  );
}

/** 上传页：一个文件输入框与一个普通按钮；输入框里的文件名写成可见文字。 */
const UPLOAD = page(
  'Upload',
  `<input type="file" aria-label="Attachment" id="file">
<button>Plain</button>
<p id="picked">picked:</p>
<script>
const file = document.getElementById('file');
file.onchange = () => {
  document.getElementById('picked').textContent =
    'picked:' + [...file.files].map((one) => one.name + '/' + one.size).join(',');
};
</script>`,
);

/** `otherSite` 给了，首页上「Other site」链接就指向它（例如另一个端口上的站点）。 */
export async function startStaticSite(options: { readonly otherSite?: string } = {}) {
  /** `/late` 页面轮询的开关。 */
  let flag = false;
  const server = http.createServer((request, response) => {
    const { port } = server.address() as AddressInfo;
    const path = new URL(request.url ?? '/', 'http://127.0.0.1').pathname;
    const send = (body: string, headers: http.OutgoingHttpHeaders = {}) => {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', ...headers });
      response.end(body);
    };
    if (path === '/') {
      send(home(options.otherSite ?? `http://localhost:${port}`));
    } else if (path === '/next') {
      send(page('Next', '<h1>Second page</h1><button>Greet</button>'));
    } else if (path === '/popup') {
      send(page('Popup', '<h1>Popup page</h1>'));
    } else if (path === '/set-cookie') {
      send(page('Set', '<p>cookie set</p>'), {
        'set-cookie': ['kept=yes; Max-Age=86400; Path=/', 'visit=yes; Path=/'],
      });
    } else if (path === '/framed') {
      send(framed(options.otherSite ?? `http://localhost:${port}`));
    } else if (path === '/embedded') {
      send(embedded(request.headers.host ?? ''));
    } else if (path === '/show-cookie') {
      send(SHOW_COOKIE);
    } else if (path === '/upload') {
      send(UPLOAD);
    } else if (path === '/flag') {
      send(flag ? 'on' : 'off', { 'content-type': 'text/plain' });
    } else if (submitPageOf(path) !== undefined) {
      send(submitPageOf(path) ?? '');
    } else {
      response.writeHead(404);
      response.end('not found');
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    /** 主站点。 */
    base: `http://127.0.0.1:${port}`,
    origin: `http://127.0.0.1:${port}`,
    /** 同一份服务的另一个站点。 */
    otherOrigin: `http://localhost:${port}`,
    /** 打开 `/late` 页面轮询的开关：页面随后往表单里加一个密码框。 */
    raiseFlag: () => {
      flag = true;
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

export type StaticSite = Awaited<ReturnType<typeof startStaticSite>>;
