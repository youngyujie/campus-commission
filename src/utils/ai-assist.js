/**
 * 本地 AI 提效助手（纯 JS 规则 + 本地数据统计，无后端 / 无大模型）
 * 单文件离线版与小程序双端均可运行，答辩可现场演示。
 *
 * 提供：
 *   priceSuggest(tasks, category)        智能定价：基于同类已成交报酬给建议区间
 *   checkPublish(form, deadlineTs)       发布前一键体检：逐项检查 + 补全建议
 *   chatScripts(ctx)                     聊天场景化话术：按订单状态/角色生成
 *   parseQuery(text)                     语义搜索：自然语言拆成结构化筛选条件
 *   semanticSearch(text, tasks)          语义搜索执行：条件过滤 + 关键词打分排序
 */
import { BUILDINGS } from './constants.js'

const CAT_NAME = { errand: '代取代买', doc: '文档制作', study: '学习辅导', photo: '拍照拍摄', other: '其他' }
const CAT_WORDS = {
  errand: ['代取', '代买', '取快递', '拿快递', '取件', '快递', '驿站', '菜鸟', '奶茶', '外卖', '买饭', '代购', '跑腿', '送到', '帮我买', '带一下', '拿一下', '取一下', '搬'],
  doc: ['ppt', 'PPT', '文档', 'word', 'Word', 'excel', 'Excel', '表格', '论文', '排版', '简历', '海报', '做表', '美化', '文案', '策划', 'pptx'],
  study: ['辅导', '补课', '高数', '英语', '期末', '复习', '作业', '讲解', '教我', '求教', '刷题', '真题', '线代', '大物', '专业课'],
  photo: ['拍照', '拍摄', '摄影', '照片', '跟拍', '毕业照', '摄像', '剪辑', '剪片', '视频', '短视频', 'vlog', 'Vlog', '写真']
}

/* ==================== ① 智能定价 ==================== */
// 取同分类已完成的报酬，给中位数与区间；样本不足则回退到全部已完成
export function priceSuggest(tasks, category) {
  const all = (tasks || []).filter(
    (t) => t && t.status === 'done' && Number(t.budget) > 0
  )
  const same = all.filter((t) => !category || t.category === category)
  const pool = same.length >= 2 ? same : all
  const prices = pool.map((t) => Number(t.budget)).sort((a, b) => a - b)
  if (!prices.length) {
    return {
      ok: true, count: 0, suggest: 15, min: 8, max: 30,
      source: '通用建议',
      msg: '暂无同类成交记录，给出校园通用参考价'
    }
  }
  const mid = prices[Math.floor(prices.length / 2)]
  const min = Math.max(1, Math.round(mid * 0.6))
  const max = Math.round(mid * 1.6)
  return {
    ok: true,
    count: prices.length,
    suggest: mid,
    min,
    max,
    source: same.length >= 2 ? (CAT_NAME[category] || '同类') + '成交价' : '全站成交价',
    msg: `基于 ${prices.length} 条${same.length >= 2 ? '同类' : ''}已完成委托的报酬中位数`
  }
}

/* ==================== ② 发布前一键体检 ==================== */
// 返回逐项清单：{ key, label, ok, tip, fix, fixLabel }
// fix 是可一键应用的值（可选），交给页面决定如何回填
export function checkPublish(form, deadlineTs, tasks) {
  const f = form || {}
  const title = String(f.title || '').trim()
  const desc = String(f.desc || '').trim()
  const place = String(f.place || '').trim()
  const budget = Number(f.budget)
  const items = []

  items.push({
    key: 'title',
    label: '标题够具体',
    ok: title.length >= 6,
    tip: title.length >= 6 ? '一眼能看懂要做什么' : '标题再补几个字（≥6 字），别人才愿意点开',
    fix: title.length >= 6 ? '' : (title ? title + '（补充说明）' : '帮我'),
    fixLabel: '补全标题'
  })
  items.push({
    key: 'desc',
    label: '需求说清楚',
    ok: desc.length >= 10,
    tip: desc.length >= 10 ? '交付方式与细节已交代' : '补一句具体要求、交付方式，减少来回沟通',
    fix: desc.length >= 10 ? '' : (desc ? desc + '；交付方式与时间到时再确认' : '具体物品 / 要求、交付地点与方式、期望完成时间'),
    fixLabel: '填入描述模板'
  })
  items.push({
    key: 'place',
    label: '地点已明确',
    ok: place.length >= 2,
    tip: place.length >= 2 ? '接单人能判断是否顺路' : '填个楼栋或地点，便于接单人判断距离',
    fix: '',
    fixLabel: ''
  })
  items.push({
    key: 'deadline',
    label: '截止时间已定',
    ok: Number(deadlineTs) > Date.now(),
    tip: Number(deadlineTs) > Date.now() ? '有明确时限，避免流单' : '选一个截止时间，接单人才好安排',
    fix: '',
    fixLabel: ''
  })

  const ps = priceSuggest(tasks, f.category)
  const budgetOk = budget > 0 && budget <= 200
  const reasonable = budgetOk && (ps.count === 0 || (budget >= Math.round(ps.min * 0.5) && budget <= Math.round(ps.max * 1.5)))
  items.push({
    key: 'budget',
    label: '报酬合理',
    ok: reasonable,
    tip: !budgetOk
      ? '填一个 1–200 元的报酬'
      : budget < Math.round(ps.min * 0.5)
        ? `偏低（同类建议 ¥${ps.min}–${ps.max}），可能没人接`
        : budget > Math.round(ps.max * 1.5)
          ? `偏高（同类建议 ¥${ps.min}–${ps.max}），可酌减`
          : `符合${ps.source}水平`,
    fix: budgetOk ? '' : String(ps.suggest),
    fixLabel: budgetOk ? '' : `采用建议 ¥${ps.suggest}`
  })

  if (f.category === 'errand') {
    const ip = Number(f.itemPrice)
    const ok = ip > 0 && ip <= 200 && Array.isArray(f.proof) && f.proof.length > 0
    items.push({
      key: 'itemPrice',
      label: '商品价与凭证',
      ok,
      tip: ok ? '代买类凭证齐全' : '代取代买需填商品价并上传小票/截图凭证',
      fix: '',
      fixLabel: ''
    })
  }

  const passed = items.filter((i) => i.ok).length
  return {
    items,
    passed,
    total: items.length,
    allOk: passed === items.length,
    price: ps
  }
}

/* ==================== ③ 聊天场景化话术 ==================== */
// ctx: { role: 'taker' | 'publisher', status, category }
// 返回按场景分组的话术，点击后填入输入框可编辑
export function chatScripts(ctx) {
  const c = ctx || {}
  const role = c.role || 'taker'
  const status = c.status || 'pending'
  const cat = CAT_NAME[c.category] || '这单'
  const groups = []

  if (role === 'taker') {
    if (status === 'pending' || status === 'assigned') {
      groups.push({
        name: '接单沟通',
        items: [
          `你好，这单${cat}我来做，方便说下具体要求吗？`,
          '我离得近，可以马上过去，预计半小时内完成',
          '请问交付地点具体在哪栋楼 / 哪个门？'
        ]
      })
    }
    groups.push({
      name: '进度同步',
      items: [
        '已经在处理啦，完成后第一时间告诉你',
        '东西拿到了，正在往你那边送',
        '遇到点小情况，可能要晚一点，抱歉'
      ]
    })
    groups.push({
      name: '交付确认',
      items: [
        '已经完成了，麻烦你看一下～',
        '放到指定位置了，收好哦',
        '方便的话确认一下交付，谢谢！'
      ]
    })
  } else {
    groups.push({
      name: '发单说明',
      items: [
        '你好，补充一下要求：具体物品和交付方式见订单描述',
        '这个时间方便吗？不方便可以商量',
        '交付时麻烦拍张照给我确认一下'
      ]
    })
    groups.push({
      name: '进度与验收',
      items: [
        '好的，辛苦了，我等你消息',
        '收到，谢谢！马上确认验收',
        '没有问题，交付很顺利，给个好评～'
      ]
    })
  }
  groups.push({
    name: '常用',
    items: ['稍等，我确认一下', '这个时间可以吗？', '收到，谢谢！']
  })
  return groups
}

/* ==================== ④ 语义搜索 ==================== */
const PLACE_ALIAS = [
  { re: /(一食堂|第一食堂|一饭)/, building: 'canteen1', place: '第一学生食堂' },
  { re: /(两江餐厅)/, building: 'restaurant', place: '两江餐厅' },
  { re: /(教学楼)/, building: 'teach', place: '教学楼' },
  { re: /(图书馆|玫瑰书苑)/, building: 'book', place: '玫瑰书苑' },
  { re: /(东门|1号门|一号门)/, building: 'gate1', place: '1号门' },
  { re: /(南门|3号门|三号门)/, building: 'gate3', place: '3号门' },
  { re: /(运动场|操场)/, building: 'sports', place: '运动场' }
]

function detectCat(text) {
  const low = String(text || '').toLowerCase()
  for (const key of Object.keys(CAT_WORDS)) {
    if (CAT_WORDS[key].some((w) => low.indexOf(w.toLowerCase()) >= 0)) return key
  }
  return ''
}

function detectBudgetMax(text) {
  // 「20块以内 / 不超过20 / 20元以下 / 预算20」
  const m = /(?:不超过|以内|以下|最多|预算|小于|低于|≤)\s*(\d+)\s*(?:块|元)?|(\d+)\s*(?:块|元)?\s*(?:以内|以下|之内)/.exec(text)
  if (m) {
    const n = Number(m[1] || m[2])
    if (n > 0 && n <= 200) return n
  }
  return 0
}

function detectPlace(text) {
  for (const p of PLACE_ALIAS) if (p.re.test(text)) return p
  const dorm = /([1-9]\d?)\s*[号栋]\s*(?:楼|公寓|宿舍)?/.exec(text)
  if (dorm) {
    const n = Number(dorm[1])
    const key = 'apt' + n
    const known = BUILDINGS.find((b) => b.key === key)
    return { building: known ? key : '', place: known ? known.name : `${n}号楼` }
  }
  return null
}

function detectDay(text) {
  if (/今天|今晚|今日/.test(text)) return 'today'
  if (/明天|明早|明晚|明日/.test(text)) return 'tomorrow'
  if (/后天/.test(text)) return 'after'
  return ''
}

// 把自然语言拆成结构化条件 + 回显 chips + 剩余关键词
export function parseQuery(text) {
  const raw = String(text || '').trim()
  const cond = { category: '', budgetMax: 0, building: '', place: '', day: '', keyword: '' }
  const chips = []
  let rest = raw

  const cat = detectCat(raw)
  if (cat) {
    cond.category = cat
    chips.push({ label: '类型', value: CAT_NAME[cat] })
  }

  const bmax = detectBudgetMax(raw)
  if (bmax) {
    cond.budgetMax = bmax
    chips.push({ label: '报酬', value: `≤¥${bmax}` })
  }

  const pl = detectPlace(raw)
  if (pl) {
    cond.building = pl.building
    cond.place = pl.place
    chips.push({ label: '地点', value: pl.place })
  }

  const day = detectDay(raw)
  if (day) {
    cond.day = day
    chips.push({ label: '时间', value: { today: '今天', tomorrow: '明天', after: '后天' }[day] })
  }

  // 去掉已识别的片段，剩下作为关键词
  rest = rest
    .replace(/(?:不超过|以内|以下|最多|预算|小于|低于|≤)\s*\d+\s*(?:块|元)?/g, ' ')
    .replace(/\d+\s*(?:块|元)?\s*(?:以内|以下|之内)/g, ' ')
    .replace(/[1-9]\d?\s*[号栋]\s*(?:楼|公寓|宿舍)?/g, ' ')
    .replace(/(今天|今晚|今日|明天|明早|明晚|明日|后天)/g, ' ')
    .replace(/(一食堂|第一食堂|一饭|两江餐厅|教学楼|图书馆|玫瑰书苑|东门|南门|1号门|3号门|运动场|操场)/g, ' ')
  for (const key of Object.keys(CAT_WORDS)) {
    for (const w of CAT_WORDS[key]) rest = rest.split(w).join(' ')
  }
  cond.keyword = rest.replace(/[的了吗呢啊，。！？、\s]+/g, ' ').trim()

  return { cond, chips, hasStruct: chips.length > 0 }
}

// 执行语义搜索：结构化条件硬过滤 + 关键词打分排序
export function semanticSearch(text, tasks) {
  const { cond, chips, hasStruct } = parseQuery(text)
  let arr = (tasks || []).filter((t) => t && t.audit === 'approved')
  if (cond.category) arr = arr.filter((t) => t.category === cond.category)
  if (cond.budgetMax) arr = arr.filter((t) => Number(t.budget) <= cond.budgetMax)
  if (cond.building) arr = arr.filter((t) => t.building === cond.building)
  else if (cond.place) arr = arr.filter((t) => String(t.place || '').indexOf(cond.place.replace(/\d+/, '')) >= 0 || String(t.place || '').indexOf(cond.place) >= 0)

  if (cond.day) {
    const start = new Date(); start.setHours(0, 0, 0, 0)
    const offset = { today: 0, tomorrow: 1, after: 2 }[cond.day]
    const from = start.getTime() + offset * 86400000
    arr = arr.filter((t) => Number(t.deadline) >= from && Number(t.deadline) < from + 86400000)
  }

  const kws = cond.keyword ? cond.keyword.split(/\s+/).filter(Boolean) : []
  if (kws.length) {
    const scored = arr.map((t) => {
      const hay = `${t.title || ''} ${t.desc || ''} ${t.place || ''}`.toLowerCase()
      const score = kws.reduce((n, k) => n + (hay.indexOf(k.toLowerCase()) >= 0 ? 1 : 0), 0)
      return { t, score }
    })
    arr = scored.filter((x) => x.score > 0).sort((a, b) => b.score - a.score).map((x) => x.t)
  }

  return { results: arr, chips, hasStruct, cond }
}
