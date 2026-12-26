import http from 'node:http';
const port = Number(process.argv[2] || 7097);
const answer = '1. Acme (acme.com) is a leading pet supplier.\n2. Beta is another option.\nSource: https://acme.com/about';
const server = http.createServer((req, res) => {
  let raw = ''; req.on('data', c => raw += c); req.on('end', () => {
    res.setHeader('content-type', 'application/json');
    if (req.url === '/health') return res.end(JSON.stringify({ ok: true }));
    if (req.url.includes(':generateContent')) {
      return res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: answer }] }, citationMetadata: { citationSources: [{ uri: 'https://acme.com/about' }] } }], usageMetadata: { totalTokenCount: 10 } }));
    }
    if (req.url === '/v1/messages') {
      return res.end(JSON.stringify({ content: [{ type: 'text', text: answer }], usage: { input_tokens: 10, output_tokens: 20 } }));
    }
    if (req.url === '/v1/chat/completions') {
      return res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: answer } }], citations: ['https://acme.com/about'], usage: { total_tokens: 20 } }));
    }
    res.statusCode = 404; res.end(JSON.stringify({ error: 'not found' }));
  });
});
server.listen(port, '127.0.0.1', () => console.log('mock-geo ' + port));
