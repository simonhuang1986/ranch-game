# -*- coding: utf-8 -*-
"""start.py — 一键启动「牧场物语 · 四季」本地服务。

用法：
  python start.py               # 默认 8100，监听 0.0.0.0
  python start.py 8100          # 指定端口
  python start.py --no-open     # 只起服务，不开浏览器
  python start.py --local-only  # 只绑 127.0.0.1
"""
import http.server
import os
import socket
import socketserver
import sys
import threading
import webbrowser

HERE = os.path.dirname(os.path.abspath(__file__))
PAGE = "index.html"
NEED = [PAGE, os.path.join("assets", "ranch.glb"), os.path.join("js", "main.js")]


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=HERE, **kw)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store, must-revalidate")
        super().end_headers()

    def log_message(self, fmt, *args):
        pass


def free_port(start, host="0.0.0.0"):
    for p in range(start, start + 40):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                s.bind((host, p))
                return p
            except OSError:
                continue
    raise SystemExit("找不到可用端口（试过 %d-%d）" % (start, start + 39))


def lan_ips():
    out = []
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ip = info[4][0]
            if not ip.startswith("127.") and ip not in out:
                out.append(ip)
    except Exception:
        pass
    if not out:
        try:
            probe = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            probe.connect(("8.8.8.8", 80))
            out.append(probe.getsockname()[0])
            probe.close()
        except Exception:
            pass
    return [ip for ip in out if not ip.startswith("169.254.")]


def main():
    args = sys.argv[1:]
    no_open = "--no-open" in args
    local_only = "--local-only" in args
    args = [a for a in args if not a.startswith("--")]
    start = int(args[0]) if args else 8100
    host = "127.0.0.1" if local_only else "0.0.0.0"
    port = free_port(start, host)

    for rel in NEED:
        p = os.path.join(HERE, rel)
        if not os.path.exists(p):
            raise SystemExit("缺少文件：%s" % p)

    socketserver.TCPServer.allow_reuse_address = True
    httpd = socketserver.ThreadingTCPServer((host, port), Handler)
    url = "http://127.0.0.1:%d/%s" % (port, PAGE)

    print("牧场物语 · 四季")
    print("  目录 : %s" % HERE)
    print("  本机 : %s" % url)
    if not local_only:
        for ip in lan_ips():
            print("  局域网: http://%s:%d/%s" % (ip, port, PAGE))
    print("  停止 : Ctrl+C 或直接关掉本窗口")
    sys.stdout.flush()

    if not no_open:
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()

    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n已停止。")
    finally:
        httpd.server_close()


if __name__ == "__main__":
    main()
