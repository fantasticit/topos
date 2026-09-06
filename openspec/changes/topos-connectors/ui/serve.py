"""仅在本机提供交互设计稿，不开放规格、凭据或仓库其他文件。"""

import argparse
import mimetypes
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

UI = Path(__file__).resolve().parent
ROOT = UI.parents[3]
FILES = {f'/{name}': UI / name for name in (
    'index.html', 'styles.css', 'modal.css', 'responsive.css', 'app.js', 'data.js'
)}
FILES['/'] = UI / 'index.html'
for name in ('tokens.css', 'assets/xiangwai-white-background-mark.png'):
    FILES[f'/packages/topos-app/src/{name}'] = ROOT / 'packages/topos-app/src' / name


class PreviewHandler(BaseHTTPRequestHandler):
    def do_GET(self):
        target = FILES.get(self.path.split('?', 1)[0])
        if target is None:
            self.send_error(404)
            return
        content = target.read_bytes()
        self.send_response(200)
        self.send_header('Content-Type', mimetypes.guess_type(target)[0] or 'application/octet-stream')
        self.send_header('Content-Length', str(len(content)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(content)

    def log_message(self, *_args):
        pass


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description='启动连接器设计预览')
    parser.add_argument('--port', type=int, default=43128)
    args = parser.parse_args()
    server = ThreadingHTTPServer(('127.0.0.1', args.port), PreviewHandler)
    print(f'设计预览：http://127.0.0.1:{args.port}', flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        server.server_close()
