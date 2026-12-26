#!/usr/bin/env python3
"""最小 SMTP 收信箱 + 断言用输出（仅测试用，不对外）。

为什么要有它：验证"邮件推送"这一环，如果只测到"调用返回 503 / 报文拼接正确"，
那证明的是代码写完了，不是**信能发出去**。真实 SMTP 又不该在测试里往客户邮箱发信。
所以起一个本地假服务器：把收到的原文落到文件，再断言 To/Subject/In-Reply-To 对不对。

用法：python3 app/tests/fixtures/smtp_sink.py <port> <outbox-file>
协议实现到刚好够 smtplib 走完：EHLO / MAIL / RCPT / DATA / QUIT。
"""
import sys, socketserver, pathlib

PORT = int(sys.argv[1])
OUT = pathlib.Path(sys.argv[2])


class Handler(socketserver.StreamRequestHandler):
    def handle(self):
        w = lambda s: self.wfile.write((s + "\r\n").encode())
        w("220 sink ESMTP")
        data_mode = False
        buf, rcpt, sender = [], [], ""
        while True:
            line = self.rfile.readline()
            if not line:
                break
            text = line.decode("utf-8", "replace").rstrip("\r\n")
            if data_mode:
                if text == ".":
                    data_mode = False
                    with OUT.open("a", encoding="utf-8") as f:
                        f.write("=== ENVELOPE from=%s to=%s\n" % (sender, ",".join(rcpt)))
                        f.write("\n".join(buf) + "\n")
                    buf = []
                    w("250 OK queued")
                    continue
                buf.append(text)
                continue
            up = text.upper()
            if up.startswith("EHLO") or up.startswith("HELO"):
                w("250-sink")
                w("250 OK")
            elif up.startswith("MAIL FROM"):
                sender = text.split(":", 1)[1].strip()
                w("250 OK")
            elif up.startswith("RCPT TO"):
                rcpt.append(text.split(":", 1)[1].strip())
                w("250 OK")
            elif up == "DATA":
                data_mode = True
                w("354 go ahead")
            elif up == "QUIT":
                w("221 bye")
                break
            elif up.startswith("RSET"):
                buf, rcpt = [], []
                w("250 OK")
            elif up.startswith("NOOP"):
                w("250 OK")
            else:
                w("250 OK")


class Server(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


if __name__ == "__main__":
    Server(("127.0.0.1", PORT), Handler).serve_forever()
