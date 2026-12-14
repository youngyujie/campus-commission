// 校园委托 · AI 接口实现（零依赖）
// 设计原则：
//   1. 规则解析永远可用 —— 没有模型额度 / 模型超时 / 报错都能演示，不阻断发布
//   2. 模型调用走环境变量（AI_API_KEY / AI_API_BASE / AI_MODEL），密钥只在服务端，绝不下发
//   3. 模型输出不可信 —— 字段白名单 + 类型校验 + 范围裁剪，越界值一律回退规则结果
const AI_TIMEOUT_MS = 3500

const CATEGORY_RULES = [
  { key: 'errand', re: /快递|取件|代取|代买|买|奶茶|外卖|拿|送到|带份|带一|帮带|跑腿|驿站|中通|圆通|顺丰|黄焖鸡|食堂/ },
  { key: 'doc', re: /PPT|ppt|文档|排版|格式化|Word|word|Excel|excel|论文格式|打印|整理资料/ },
  { key: 'study', re: /辅导|补习|讲课|题|学习|英语|高数|编程|答疑|教/ },
  { key: 'photo', re: /拍照|拍摄|跟拍|摄影|录像|写真|视频/ }
]

// 楼栋规则：把「5号楼」这类口语映射到现有校区地点
const BUILDING_RULES = [
  { key: 'apt16', re: /([1-6])号(楼|学生公寓)/ },
  { key: 'apt8', re: /8号(楼|学生公寓)/ },
  { key: 'apt9', re: /9号(楼|学生公寓)/ },
  { key: 'canteen1', re: /第一?.?食堂|食堂/ },
  { key: 'teach', re: /教学楼|教室/ },
  { key: 'gate1', re: /1号门|大门|校门/ },
  { key: 'rose', re: /玫瑰/ },
  { key: 'parking', re: /停车场|停车/ }
]

const BANNED = [
  '代考', '替考', '代写论文', '论文代写', '代刷课', '刷课',
  '代写作业', '作业代写', '代课', '替课', '代签到', '考试答案',
  '枪手', '刷单', '代体测', '代体检', '代测', '替跑', '小抄',
  '作弊', '包过', '代刷网课', '刷网课', '代刷单'
]

function clampBudget(n) {
  const v = Math.round(Number(n))
  if (!Number.isFinite(v) || v <= 0) return 0
  return Math.min(200, v)
}

function parseBuilding(text) {
  for (const rule of BUILDING_RULES) {
    if (rule.re.test(text)) return rule.key
  }
  return ''
}

function parseCategory(text) {
  for (const rule of CATEGORY_RULES) {
    if (rule.re.test(text)) return rule.key
  }
  return 'other'
}

function parseDeadline(text) {
  const now = new Date()
  const m = /(\d{1,2})[点:：](\d{1,2})?/.exec(text)
  let hour = m ? Number(m[1]) : NaN
  let minute = m && m[2] ? Number(m[2]) : 0
  if (Number.isFinite(hour)) {
    if (/下午|晚上/.test(text) && hour < 12) hour += 12
    if (/上午|早上/.test(text) && hour === 12) hour = 0
    if (hour <= 23 && minute <= 59) {
      const d = new Date(now)
      d.setHours(hour, minute, 0, 0)
      if (/明天/.test(text)) d.setDate(d.getDate() + 1)
      else if (/后天/.test(text)) d.setDate(d.getDate() + 2)
      // 已经过去的时刻按「明天同一时间」处理
      if (d.getTime() <= now.getTime()) d.setDate(d.getDate() + 1)
      return d.getTime()
    }
  }
  if (/明天/.test(text)) return now.getTime() + 86400000
  return 0
}

function parsePlace(text) {
  // 从匹配词往回找最多 8 个字，但遇到时间词/动词就停，避免把整句话当地点
  const m = /([^\s，,。]{0,8}(?:号楼|学生公寓|食堂|教学楼|驿站|门|广场|书苑|餐厅))/.exec(text)
  if (!m) return ''
  let s = m[1]
  // 贪婪匹配到最后一个动词/语气词，剥掉整段前缀：「明天下午三点帮我去菜鸟驿站」→「菜鸟驿站」
  s = s.replace(/^.*(?:帮我|帮忙|去|到|在|送到|前往)/, '')
  if (!s) s = m[1].replace(/^.*(?:明天|后天|今天|\d+点)/, '') || m[1]
  return s.slice(0, 30)
}

function makeTitle(text, category) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim()
  if (!clean) return ''
  // 保留动作短句，去掉金额与纯时间词，控制在 30 字内
  let t = clean
    .replace(/[，,。].*$/, '')
    .replace(/给?\s*\d+\s*(块|元)/g, '')
    .trim()
  if (t.length > 30) t = t.slice(0, 30)
  return t || clean.slice(0, 30)
}

// 纯规则解析：永远可用
function ruleParseTask(text) {
  const raw = String(text || '').trim()
  const category = parseCategory(raw)
  const budgetMatch = /(?:给|报酬|酬谢|价格|钱)?\s*(\d+(?:\.\d+)?)\s*(?:块|元|rmb|RMB)/.exec(raw)
  const building = parseBuilding(raw)
  const place = parsePlace(raw)
  return {
    title: makeTitle(raw, category),
    desc: raw.slice(0, 200),
    category,
    place,
    building,
    budget: budgetMatch ? clampBudget(budgetMatch[1]) : 0,
    deadline: parseDeadline(raw),
    urgent: /急|尽快|马上|加急/.test(raw),
    _source: 'rule'
  }
}

// 模型解析（可选）：只接受 OpenAI 兼容的 chat/completions 接口
async function modelParseTask(text, env) {
  const key = env.AI_API_KEY || ''
  if (!key) return null
  const base = String(env.AI_API_BASE || 'https://api.openai.com/v1').replace(/\/+$/, '')
  const model = env.AI_MODEL || 'gpt-4o-mini'
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), AI_TIMEOUT_MS)
  try {
    const prompt =
      '你是校园委托平台的发单助手。把用户的话解析成 JSON，只输出 JSON，字段：' +
      'title(string,<=30字), desc(string), category(errand|doc|study|photo|other), ' +
      'place(string), building(string), budget(number,1-200), deadline(毫秒时间戳或0), urgent(boolean)。' +
      '用户输入：' + text
    const r = await fetch(base + '/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: prompt }],
        temperature: 0,
        response_format: { type: 'json_object' }
      }),
      signal: ctrl.signal
    })
    if (!r.ok) return null
    const j = await r.json()
    const content = j && j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content
    if (!content) return null
    const obj = typeof content === 'string' ? JSON.parse(content) : content
    return obj && typeof obj === 'object' ? obj : null
  } catch (e) {
    return null
  } finally {
    clearTimeout(timer)
  }
}

// 白名单校验：模型给的值只在「合法且合理」时采用，否则用规则值兜底
async function parseTask(text, env) {
  const rule = ruleParseTask(text)
  const ai = await modelParseTask(text, env || process.env)
  if (!ai) return rule
  const allowedCat = ['errand', 'doc', 'study', 'photo', 'other']
  const out = Object.assign({}, rule)
  if (typeof ai.title === 'string' && ai.title.trim()) out.title = String(ai.title).trim().slice(0, 30)
  if (typeof ai.desc === 'string' && ai.desc.trim()) out.desc = String(ai.desc).trim().slice(0, 200)
  if (allowedCat.indexOf(ai.category) >= 0) out.category = ai.category
  if (typeof ai.place === 'string' && ai.place.trim()) out.place = String(ai.place).trim().slice(0, 40)
  if (typeof ai.building === 'string' && ai.building.trim()) out.building = String(ai.building).trim().slice(0, 40)
  const b = clampBudget(ai.budget)
  if (b > 0) out.budget = b
  if (Number.isFinite(Number(ai.deadline)) && Number(ai.deadline) > Date.now()) out.deadline = Number(ai.deadline)
  if (typeof ai.urgent === 'boolean') out.urgent = ai.urgent
  out._source = 'ai'
  return out
}

// 基于历史成交价给建议：同分类已完成任务报酬的中位数与区间
function priceHint(tasks, category) {
  const done = (tasks || []).filter(
    (t) => t && t.status === 'done' && (!category || t.category === category)
  )
  const prices = done.map((t) => Number(t.budget)).filter((n) => Number.isFinite(n) && n > 0).sort((a, b) => a - b)
  if (!prices.length) {
    return { ok: true, count: 0, suggest: 20, min: 10, max: 50, msg: '暂无同类成交记录，给出通用建议' }
  }
  const mid = prices[Math.floor(prices.length / 2)]
  return {
    ok: true,
    count: prices.length,
    suggest: mid,
    min: prices[0],
    max: prices[prices.length - 1],
    msg: '基于 ' + prices.length + ' 条同类已完成委托的报酬中位数'
  }
}

// 发布前违规语义识别：规则命中直接拦截；有模型时再补一层语义判断
function moderateSync(text) {
  const raw = String(text || '')
  const hit = BANNED.filter((w) => raw.indexOf(w) >= 0)
  return {
    ok: true,
    banned: hit.length > 0,
    words: hit,
    suggestion: hit.length ? '该委托涉及平台禁止的内容，请修改后再发布' : '',
    _source: 'rule'
  }
}

async function modelModerate(text, env) {
  const key = env.AI_API_KEY || ''
  if (!key) return null
  const base = String(env.AI_API_BASE || 'https://api.openai.com/v1').replace(/\/+$/, '')
  const model = env.AI_MODEL || 'gpt-4o-mini'
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), AI_TIMEOUT_MS)
  try {
    const r = await fetch(base + '/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify({
        model,
        messages: [{
          role: 'user',
          content: '判断下面这条校园委托是否违规（学术作弊、刷单、代考代写等）。只输出 JSON：{"banned":boolean,"reason":"少于30字"}。内容：' + text
        }],
        temperature: 0,
        response_format: { type: 'json_object' }
      }),
      signal: ctrl.signal
    })
    if (!r.ok) return null
    const j = await r.json()
    const content = j && j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content
    const obj = typeof content === 'string' ? JSON.parse(content) : content
    return obj && typeof obj.banned === 'boolean' ? obj : null
  } catch (e) {
    return null
  } finally {
    clearTimeout(timer)
  }
}

async function moderate(text, env) {
  const rule = moderateSync(text)
  if (rule.banned) return rule // 规则命中直接拦，不浪费模型额度
  const ai = await modelModerate(text, env || process.env)
  if (ai && ai.banned) {
    return {
      ok: true, banned: true, words: [],
      suggestion: String(ai.reason || '该委托可能涉及违规内容').slice(0, 30),
      _source: 'ai'
    }
  }
  return rule
}

function aiStatus(env) {
  const e = env || process.env
  return { configured: !!e.AI_API_KEY, model: e.AI_MODEL || (e.AI_API_KEY ? 'gpt-4o-mini' : ''), timeoutMs: AI_TIMEOUT_MS }
}

module.exports = { ruleParseTask, parseTask, priceHint, moderateSync, moderate, aiStatus }
