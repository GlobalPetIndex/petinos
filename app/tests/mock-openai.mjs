import http from 'node:http';
const port = Number(process.argv[2] || 7099);

/**
 * 离线 LLM 桩：只按 prompt 的形态返回**结构正确**的假内容，
 * 用来在没有真实模型额度时跑全链路回归（JSON 结构、中文对照、[待确认] 占位）。
 * 它不验证文案质量，文案质量由真模型人工验收；这里要保证的是
 * "解析层/落库层/缓存层"不会因为桩返回了纯文本而全线误报。
 */
function replyFor(prompt) {
  if (/Translate into Simplified Chinese/.test(prompt)) {
    return '【中文译文】我们已收到您关于订单与报价的来信，正在核对相关产品、数量与交期细节。' +
      '涉及价格与承诺交期的内容需经业务确认，请稍候，我们会尽快回复并附上确认后的方案。';
  }
  if (/只输出 JSON/.test(prompt)) {
    const outreach = prompt.includes('subject_zh');
    const body = 'Dear customer,\n\nI am following up on our quotation and would appreciate your feedback on the proposed items and quantities. ' +
      'Please confirm the preferred delivery schedule and target price [待确认] so that we can reserve production capacity.\n\nBest regards,\nPetInOS';
    const obj = {
      subject: outreach ? 'Pet supplies for your stores' : 'Follow-up on your quotation',
      body
    };
    if (outreach) {
      obj.subject_zh = '适合贵门店的宠物用品推荐';
      obj.body_zh = '您好，我们注意到贵司在宠物用品领域的业务，想推荐几款适合贵司渠道的产品。' +
        '关于价格、认证与交期等具体信息需进一步确认，暂以 [待确认] 标注。' +
        '如方便，我们可以先寄送目录或安排一次简短沟通，看看是否有合作空间。';
    }
    return JSON.stringify(obj);
  }
  let text = 'mock-cloud-ok: ' + prompt.slice(0, 40);
  if (prompt.includes('[待确认]')) text += ' [待确认]';
  return text;
}

const server = http.createServer((req, res) => {
  let raw = '';
  req.on('data', c => raw += c);
  req.on('end', () => {
    if (req.method === 'POST' && req.url === '/v1/chat/completions') {
      if (!String(req.headers.authorization || '').startsWith('Bearer test')) {
        res.writeHead(401, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: 'bad key' }));
      }
      const body = JSON.parse(raw || '{}');
      const prompt = (body.messages || []).map(m => typeof m.content === 'string' ? m.content : '').join('\n');
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({
        id: 'mock', object: 'chat.completion', model: body.model || 'mock-cloud',
        choices: [{ index: 0, message: { role: 'assistant', content: replyFor(prompt) }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 }
      }));
    }
    res.writeHead(404); res.end('not found');
  });
});
server.listen(port, '127.0.0.1', () => console.log('mock-openai ' + port));
