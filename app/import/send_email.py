#!/usr/bin/env python3
import os, smtplib, ssl, sys, json
from email.message import EmailMessage
from pathlib import Path
subject=sys.argv[1] if len(sys.argv)>1 else 'PetInOS reminder'
body=sys.argv[2] if len(sys.argv)>2 else ''
host=os.environ.get('SMTP_HOST',''); port=int(os.environ.get('SMTP_PORT','587'))
user=os.environ.get('SMTP_USER',''); password=os.environ.get('SMTP_PASS','')
sender=os.environ.get('SMTP_FROM') or user
# 显示名与 Reply-To 分开配：发件地址受 SMTP 服务商限制（Hostinger 实测
# "Sender address rejected: not owned by user"，From 必须是认证帐号本人），
# 但显示名和回信地址不受限 —— 收件人看到的是 "PetIn.AI"，回信也会回到 example.com。
from_name=os.environ.get('SMTP_FROM_NAME','').strip()
reply_to=os.environ.get('SMTP_REPLY_TO','').strip()
to=[x.strip() for x in (os.environ.get('MAIL_TO') or os.environ.get('REMINDER_EMAILS','')).split(',') if x.strip()]
if not host or not to or not sender: raise SystemExit('SMTP not configured')
msg=EmailMessage(); msg['From']=f'{from_name} <{sender}>' if from_name else sender
msg['To']=', '.join(to); msg['Subject']=subject; msg.set_content(body)
if reply_to: msg['Reply-To']=reply_to
# 会话头（可选）：回信要挂回客户原来的那一串，否则在 Outlook / Gmail 里
# 显示成一封全新的信 —— 客户看不到上下文，销售也追不到线索。
# 只允许这几个键：任意头都能注入的话，别人就能伪造 Auto-Submitted / List-Unsubscribe。
try:
    extra=json.loads(os.environ.get('MAIL_HEADERS') or '{}')
except Exception:
    extra={}
for k in ('Message-ID','In-Reply-To','References'):
    v=str(extra.get(k) or '').strip()
    if v:
        # 头部出现换行＝头注入，直接拒发而不是清洗（清洗过的东西没人看得懂）
        if '\n' in v or '\r' in v: raise SystemExit(f'invalid header {k}')
        msg[k]=v
att=os.environ.get('MAIL_ATTACH','')
if att and Path(att).is_file():
    msg.add_attachment(Path(att).read_bytes(), maintype='application', subtype='pdf', filename=Path(att).name)
if port==465:
    ctx=ssl.create_default_context()
    with smtplib.SMTP_SSL(host,port,context=ctx,timeout=15) as s:
        if user: s.login(user,password)
        s.send_message(msg)
else:
    with smtplib.SMTP(host,port,timeout=15) as s:
        s.ehlo()
        if os.environ.get('SMTP_TLS','1') != '0':
            s.starttls(context=ssl.create_default_context()); s.ehlo()
        if user: s.login(user,password)
        s.send_message(msg)
print('sent',len(to))
