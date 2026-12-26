#!/usr/bin/env python3
"""从 IMAP 信箱抓最近的若干封邮件，输出 JSON 数组。

为什么是 python 而不是 node：
  这条线上已经有 smtplib 的先例（app/import/send_email.py），宿主机的
  python3 一定在；而 app/package.json 里只有 pg 一个依赖，为一个 IMAP
  客户端引 npm 包会连带改动 lockfile 与部署镜像。imaplib + email 都是标准库。

输出契约（server.mjs 按这个吃）：
  成功 → stdout 一个 JSON 数组，每项见 parse_message()
  未配置 → exit 3（调用方据此回"未配置"，而不是当成服务器错误）
  连不上/认证失败 → exit 1，stderr 一行原因

测试性：
  IMAP 服务器不是随时都有的，所以解析逻辑与网络逻辑分开，
  `--eml <file>` / `--eml-dir <dir>` 直接吃 RFC822 原文，不碰网络。
  没有这条路径的话，"解析对不对"就只能靠线上真收一封信才知道。
"""
import sys, os, json, ssl, imaplib, email
from email import policy
from email.header import decode_header, make_header
from email.utils import parsedate_to_datetime, getaddresses
from pathlib import Path

MAX_BODY = 200_000        # 单封正文上限，防止一封带巨型 HTML 的信撑爆 jsonb
SNIPPET = 400


def _hdr(v):
    """RFC2047 编码的标题解成人类可读。解不开就原样返回，别抛。"""
    if not v:
        return ''
    try:
        return str(make_header(decode_header(v))).strip()
    except Exception:
        return str(v).strip()


def _addr_list(v):
    """把 'A <a@x>, b@y' 归一成 'a@x, b@y'（小写、去重、保序）。"""
    out, seen = [], set()
    try:
        for _name, addr in getaddresses([v or '']):
            a = (addr or '').strip().lower()
            if a and a not in seen:
                seen.add(a)
                out.append(a)
    except Exception:
        pass
    return ', '.join(out)


def _from_name(v):
    try:
        for name, addr in getaddresses([v or '']):
            if (addr or '').strip():
                return _hdr(name).strip()
    except Exception:
        pass
    return ''


def _html_to_text(s):
    """没有 bs4 也不该有。粗暴剥标签对"识别意图"足够 ——
    我们要的是"客户说了什么"，不是能拿去渲染的排版。"""
    import re
    s = re.sub(r'(?is)<(script|style)[^>]*>.*?</\1>', ' ', s or '')
    s = re.sub(r'(?s)<br\s*/?>|</p>|</div>|</tr>', '\n', s)
    s = re.sub(r'(?s)<[^>]+>', ' ', s)
    s = (s.replace('&nbsp;', ' ').replace('&amp;', '&').replace('&lt;', '<')
          .replace('&gt;', '>').replace('&quot;', '"').replace('&#39;', "'"))
    return re.sub(r'[ \t]+', ' ', s)


def _parts(msg):
    """返回 (text, html, attachments)。遍历所有 part，跳过附件正文。"""
    text, html, atts = '', '', []
    for part in msg.walk():
        ctype = (part.get_content_type() or '').lower()
        disp = (part.get('Content-Disposition') or '').lower()
        fname = part.get_filename()
        if fname is not None or 'attachment' in disp:
            atts.append({
                'name': _hdr(fname) if fname else '',
                'type': ctype,
                'size': len(part.get_payload(decode=True) or b''),
            })
            continue
        if part.is_multipart():
            continue
        try:
            payload = part.get_payload(decode=True)
        except Exception:
            continue
        if payload is None:
            continue
        charset = part.get_content_charset() or 'utf-8'
        try:
            body = payload.decode(charset, errors='replace')
        except (LookupError, UnicodeDecodeError):
            body = payload.decode('utf-8', errors='replace')
        if ctype == 'text/plain' and not text:
            text = body
        elif ctype == 'text/html' and not html:
            html = body
    return text, html, atts


def parse_message(raw, uid=None, uidvalidity=None, mailbox='INBOX', account=''):
    """把一封 RFC822 原文解析成一行数据库记录（不含 id / tenant）。"""
    msg = email.message_from_bytes(raw, policy=policy.default)
    text, html, atts = _parts(msg)
    if not text and html:
        text = _html_to_text(html)
    text = (text or '')[:MAX_BODY]
    html = (html or '')[:MAX_BODY]

    subject = _hdr(msg.get('Subject'))
    msgid = (msg.get('Message-ID') or '').strip().strip('<>')
    irt = (msg.get('In-Reply-To') or '').strip().strip('<>')
    refs = (msg.get('References') or '').strip()

    # 会话键：References 的**第一个** id 是这一串对话的根；
    # 没有 References 就用 In-Reply-To；再没有就自成一根。
    thread = ''
    if refs:
        first = refs.split()[0].strip().strip('<>') if refs.split() else ''
        thread = first
    if not thread:
        thread = irt or msgid

    dt = None
    if msg.get('Date'):
        try:
            dt = parsedate_to_datetime(msg.get('Date')).isoformat()
        except Exception:
            dt = None

    return {
        'uid': uid,
        'uidvalidity': uidvalidity,
        'mailbox': mailbox,
        'account': account,
        'message_id': msgid,
        'in_reply_to': irt,
        'thread_key': thread,
        'from_addr': _addr_list(msg.get('From')),
        'from_name': _from_name(msg.get('From')),
        'to_addrs': _addr_list(msg.get('To')),
        'cc_addrs': _addr_list(msg.get('Cc')),
        'subject': subject,
        'body_text': text,
        'body_html': html,
        'snippet': ' '.join((text or '').split())[:SNIPPET],
        'sent_at': dt,
        'attachments': atts,
    }


def from_imap(limit=20, account=''):
    host = os.environ.get('IMAP_HOST', '').strip()
    port = int(os.environ.get('IMAP_PORT', '993') or 993)
    user = os.environ.get('IMAP_USER', '').strip()
    password = os.environ.get('IMAP_PASS', '')
    mailbox = os.environ.get('IMAP_MAILBOX', 'INBOX') or 'INBOX'
    use_tls = os.environ.get('IMAP_TLS', '1') != '0'

    if not host or not user:
        print('IMAP 未配置（需要 IMAP_HOST / IMAP_USER / IMAP_PASS）', file=sys.stderr)
        sys.exit(3)

    try:
        if port == 993 or use_tls:
            conn = imaplib.IMAP4_SSL(host, port, ssl_context=ssl.create_default_context(), timeout=20)
        else:
            conn = imaplib.IMAP4(host, port, timeout=20)
    except Exception as e:
        print(f'连不上 IMAP {host}:{port} → {e}', file=sys.stderr)
        sys.exit(1)

    try:
        conn.login(user, password)
    except Exception as e:
        print(f'IMAP 认证失败（{user}）→ {e}', file=sys.stderr)
        sys.exit(1)

    out = []
    try:
        typ, _ = conn.select(mailbox, readonly=True)   # readonly：抓信不能顺手改已读状态
        if typ != 'OK':
            print(f'打不开信箱 {mailbox}', file=sys.stderr)
            sys.exit(1)
        # UIDVALIDITY：UID 只在这个值不变的前提下有效
        uidval = None
        try:
            typ, d = conn.status(mailbox, '(UIDVALIDITY)')
            if typ == 'OK' and d and d[0]:
                s = d[0].decode() if isinstance(d[0], bytes) else str(d[0])
                uidval = int(s.split('UIDVALIDITY')[1].strip().strip('()'))
        except Exception:
            uidval = None

        typ, data = conn.uid('search', None, 'ALL')
        uids = (data[0] or b'').split() if data and data[0] else []
        for u in uids[-int(limit):]:                      # 只要最近的 N 封
            try:
                typ, d = conn.uid('fetch', u, '(BODY.PEEK[])')   # PEEK：不改 \Seen
                raw = b''
                for item in d or []:
                    if isinstance(item, tuple) and len(item) >= 2:
                        raw = item[1]
                        break
                if not raw:
                    continue
                out.append(parse_message(raw, uid=int(u), uidvalidity=uidval, mailbox=mailbox, account=account))
            except Exception as e:
                # 单封失败不能拖垮整批 —— 其余邮件照收，失败的那封留痕
                out.append({'_error': f'uid={u.decode() if isinstance(u, bytes) else u}: {e}'})
    finally:
        try:
            conn.logout()
        except Exception:
            pass
    return out


def main():
    args = sys.argv[1:]
    limit = 20
    account = os.environ.get('IMAP_ACCOUNT', '')
    for a in args:
        if a.startswith('--limit='):
            limit = int(a.split('=', 1)[1])
        elif a.startswith('--account='):
            account = a.split('=', 1)[1]

    if '--eml' in args:
        p = Path(args[args.index('--eml') + 1])
        print(json.dumps(parse_message(p.read_bytes()), ensure_ascii=False))
        return
    if '--eml-dir' in args:
        d = Path(args[args.index('--eml-dir') + 1])
        rows = [parse_message(p.read_bytes(), uid=i + 1, mailbox='INBOX', account=account)
                for i, p in enumerate(sorted(d.glob('*.eml')))]
        print(json.dumps(rows, ensure_ascii=False))
        return

    print(json.dumps(from_imap(limit=limit, account=account), ensure_ascii=False))


if __name__ == '__main__':
    main()
