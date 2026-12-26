import socketserver, sys, threading, time
PORT=int(sys.argv[1]) if len(sys.argv)>1 else 2525
class H(socketserver.StreamRequestHandler):
    def handle(self):
        self.wfile.write(b'220 mock-smtp ESMTP\r\n'); data=False; buf=[]
        while True:
            line=self.rfile.readline()
            if not line: break
            s=line.decode('utf-8','replace').rstrip('\r\n')
            if data:
                if s=='.':
                    with open('/tmp/petinos-mock-smtp.log','a') as f: f.write('\n'.join(buf)+'\n---\n')
                    self.wfile.write(b'250 OK queued\r\n'); data=False; buf=[]
                else: buf.append(s)
                continue
            u=s.upper()
            if u.startswith('EHLO') or u.startswith('HELO'): self.wfile.write(b'250-mock\r\n250 OK\r\n')
            elif u.startswith('MAIL FROM') or u.startswith('RCPT TO'): self.wfile.write(b'250 OK\r\n')
            elif u=='DATA': self.wfile.write(b'354 End data with <CR><LF>.<CR><LF>\r\n'); data=True
            elif u=='QUIT': self.wfile.write(b'221 Bye\r\n'); break
            elif u=='RSET': self.wfile.write(b'250 OK\r\n')
            else: self.wfile.write(b'250 OK\r\n')
class S(socketserver.ThreadingTCPServer): allow_reuse_address=True
S(('127.0.0.1',PORT),H).serve_forever()
