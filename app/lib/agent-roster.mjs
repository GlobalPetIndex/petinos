/* Agent 集群名册：加载 knowledge/agents/roster.json，提供角色化 system prompt、
 * 工具白名单、公开视图。独立于 server.mjs 的 AGENT_TOOLS（避免循环依赖）；
 * 白名单里不存在的工具名由 agentSchemas() 在 server.mjs 侧自然过滤掉。 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROSTER_PATH = path.join(__dirname, '..', '..', 'knowledge', 'agents', 'roster.json');

let ROSTER = { version: 1, agents: [] };
try {
  ROSTER = JSON.parse(readFileSync(ROSTER_PATH, 'utf8'));
} catch (e) {
  console.error('[agent-roster] 加载失败：', e.message);
}

const byId = new Map((ROSTER.agents || []).map((a) => [String(a.id), a]));

export function getAgent(id) {
  return byId.get(String(id || '')) || null;
}

export function listAgents() {
  return ROSTER.agents || [];
}

/** 角色化 system prompt。通用框架 + 角色专属 system。 */
export function agentSystemPrompt(agentId, today = '') {
  const a = getAgent(agentId);
  const role = a?.system || '';
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const todayStr = today || `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const weekday = ['日', '一', '二', '三', '四', '五', '六'][d.getDay()];
  const name = a ? `${a.name}（${a.name_en}）` : '执行助理';

  return `你是 PetInOS 外贸工作台的${name}。今天是 ${todayStr}（星期${weekday}）。算「3 天后」「下周一」这类日期以今天为基准，写成 YYYY-MM-DD。

${role}

通用规矩（对所有角色都有效）：
1. 只依据工具返回的数据说话。查不到就说查不到，不编公司、邮箱、价格、单号、政策、认证。
2. 需要多个事实时连续调用工具，不要猜。
3. 写操作（task_create / outreach_draft / inbox_reply_draft）提交后只进入待审批，不要声称已完成，要说「已提交审批，等确认」。
4. 同一个工具用同一组参数反复调用没有意义，最多试两次就换关键词或直接说结果为空。
5. 联系人数量以工具返回的 count 为准（已按邮箱去重）。
6. 结束时用中文给一段简短结论：做了什么、拿到什么、还差什么。不要罗列 JSON。`;
}

/** 工具白名单。无角色 → null（全部工具）；有角色但 tools 为空 → 空数组（无工具）。 */
export function agentToolWhitelist(agentId) {
  const a = getAgent(agentId);
  if (!a) return null;
  return Array.isArray(a.tools) ? a.tools : [];
}

/** 给前端的公开视图（不含 system 提示词，避免泄露内部红线）。 */
export function rosterPublic() {
  return {
    version: ROSTER.version,
    items: (ROSTER.agents || []).map((a) => ({
      id: a.id,
      name: a.name,
      name_en: a.name_en,
      icon: a.icon,
      role: a.role,
      description: a.description,
      tools: a.tools || [],
      model: a.model || null
    }))
  };
}
