/**
 * 一句话发单 · 本地解析引擎
 * 纯 JS 规则实现，不依赖后端 / 大模型，单文件离线与小程序双端均可运行。
 * parseSentence(text) -> { title, desc, category, budget, place, building, dateValue, timeValue, hits, needItemPrice }
 */
import { BUILDINGS } from './constants.js'

const CN_NUM = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10, 十一: 11, 十二: 12, 十三: 13, 十四: 14, 十五: 15, 十六: 16, 十七: 17, 十八: 18, 十九: 19, 二十: 20, 半: 0.5 }

function cn2num(s) {
  if (!s) return NaN
  if (/^\d+$/.test(s)) return Number(s)
  if (s === '十') return 10
  if (s.indexOf('十') >= 0) {
    const parts = s.split('十')
    const a = parts[0] ? (CN_NUM[parts[0]] || 1) : 1
    const b = parts[1] ? CN_NUM[parts[1]] : 0
    if (b === 0.5) return a * 10 + 30
    return a * 10 + (b || 0)
  }
  return CN_NUM[s]
}

const CAT_RULES = [
  { key: 'errand', words: ['代取', '代买', '取快递', '拿快递', '取件', '快递', '驿站', '菜鸟', '奶茶', '外卖', '买饭', '代购', '跑腿', '送到', '帮我买', '带一下', '拿一下', '取一下'] },
  { key: 'doc', words: ['ppt', 'PPT', '文档', 'word', 'Word', 'excel', 'Excel', '表格', '论文', '排版', '简历', '海报', '做表', '美化', '文案', '策划', 'pptx'] },
  { key: 'study', words: ['辅导', '补课', '高数', '英语', '期末', '复习', '作业', '讲解', '教我', '求教', '刷题', '真题', '线代', '大物', '专业课'] },
  { key: 'photo', words: ['拍照', '拍摄', '摄影', '照片', '跟拍', '毕业照', '摄像', '剪辑', '剪片', '视频', '短视频', 'vlog', 'Vlog', '写真'] }
]

const PLACE_ALIAS = [
  { re: /(一食堂|第一食堂|一饭)/, building: 'canteen1', place: '第一学生食堂' },
  { re: /(两江餐厅)/, building: 'restaurant', place: '两江餐厅' },
  { re: /(教学楼)/, building: 'teach', place: '教学楼' },
  { re: /(图书馆)/, building: 'book', place: '玫瑰书苑' },
  { re: /(玫瑰书苑)/, building: 'book', place: '玫瑰书苑' },
  { re: /(玫瑰花苑)/, building: 'rose', place: '玫瑰花苑' },
  { re: /(实训楼)/, building: 'train1', place: '第一实训楼' },
  { re: /(东门|1号门|一号门)/, building: 'gate1', place: '1号门（学校进出口）' },
  { re: /(2号门|二号门)/, building: 'gate2', place: '2号门（停车场）' },
  { re: /(南门|3号门|三号门)/, building: 'gate3', place: '3号门（学校进出口）' },
  { re: /(4号门|四号门)/, building: 'gate4', place: '4号门（学校出口）' },
  { re: /(5号门|五号门)/, building: 'gate5', place: '5号门（学校出口）' },
  { re: /(运动场|操场)/, building: 'sports', place: '运动场' },
  { re: /(音乐广场|月光广场)/, building: 'plaza', place: '月光音乐广场' }
]

function pad(n) { return n < 10 ? '0' + n : String(n) }

function detectCategory(text) {
  for (const rule of CAT_RULES) {
    if (rule.words.some((w) => text.toLowerCase().indexOf(String(w).toLowerCase()) >= 0)) return rule.key
  }
  return 'other'
}

function detectBudget(text) {
  // 先抓「给/报酬/出/悬赏 + 数字 + 块/元」，再抓任意「数字 + 块/元」
  const pats = [
    /(?:给我?|报酬|酬劳|悬赏|出|价钱?|预算|省|给到)\s*(\d+(?:\.\d+)?|[一二两三四五六七八九十]+)\s*(?:块|元|rmb|RMB|¥)?/g,
    /(\d+(?:\.\d+)?|[一二两三四五六七八九十]+)\s*(?:块钱|块|元)(?:钱)?/g
  ]
  let val = NaN
  for (const re of pats) {
    let m
    let last = NaN
    while ((m = re.exec(text)) !== null) {
      const n = Number(m[1])
      const v = isNaN(n) ? cn2num(m[1]) : n
      if (!isNaN(v) && v > 0 && v <= 200) last = v
    }
    if (!isNaN(last)) { val = last; break }
  }
  return isNaN(val) ? '' : String(val)
}

function detectTime(text) {
  const now = new Date()
  let dayOffset = 0
  if (/后天/.test(text)) dayOffset = 2
  else if (/明天|明早|明晚|明日/.test(text)) dayOffset = 1
  else if (/今天|今晚|今日/.test(text)) dayOffset = 0

  let hour = NaN
  let minute = 0
  // 下午/晚上/中午 3点 -> 15/19/12；晚上8点 -> 20
  const pm = /(下午|晚上|傍晚|今晚|明晚)\s*([一二两三四五六七八九十\d]+)\s*[点:：时]/.exec(text)
  const noon = /中午\s*([一二两三四五六七八九十\d]+)\s*[点:：时]/.exec(text)
  const am = /(上午|早上|明早|早晨)\s*([一二两三四五六七八九十\d]+)\s*[点:：时]/.exec(text)
  const anyClock = /([一二两三四五六七八九十\d]+)\s*[点:：]\s*([一二两三四五六七八九十\d]{1,2})?\s*分?/.exec(text)
  const halfHour = /([一二两三四五六七八九十\d]+)\s*点半/.exec(text)

  if (pm) { hour = cn2num(pm[2]); if (hour < 12) hour += 12 }
  else if (noon) { hour = cn2num(noon[1]); if (hour < 11) hour += 12 }
  else if (am) { hour = cn2num(am[1]) }
  else if (halfHour) { hour = cn2num(halfHour[1]); minute = 30 }
  else if (anyClock) { hour = cn2num(anyClock[1]); minute = anyClock[2] ? (cn2num(anyClock[2]) || 0) : 0 }

  if (isNaN(hour) || hour < 0 || hour > 23 || minute > 59) return null

  const d = new Date(now.getTime() + dayOffset * 86400000)
  // 若无明确「明天/后天」，只说「下午3点」且已过，则顺延到明天
  if (dayOffset === 0 && !/今天|今晚|今日/.test(text)) {
    const probe = new Date(d); probe.setHours(hour, minute, 0, 0)
    if (probe.getTime() < now.getTime()) d.setTime(d.getTime() + 86400000)
  }
  return {
    dateValue: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
    timeValue: `${pad(hour)}:${pad(minute)}`,
    label: `${dayOffset === 0 ? '今天' : dayOffset === 1 ? '明天' : '后天'} ${pad(hour)}:${pad(minute)}`
  }
}

function detectPlace(text) {
  for (const p of PLACE_ALIAS) {
    if (p.re.test(text)) return { building: p.building, place: p.place }
  }
  // 宿舍楼：3号楼 / 5栋 / 1-6号公寓
  const dorm = /([一二两三四五六七八九十\d]+)[号栋]\s*(?:楼|公寓|宿舍)/.exec(text)
  if (dorm) {
    const n = cn2num(dorm[1])
    if (!isNaN(n)) {
      const key = 'apt' + n
      const known = BUILDINGS.find((b) => b.key === key)
      return { building: known ? known.key : 'apt16', place: known ? known.name : `${n}号学生公寓` }
    }
  }
  return null
}

function makeTitle(text, cat) {
  let t = String(text || '').trim().replace(/^(帮我|请|麻烦|求|想找人|有没有人)/, '')
  t = t.replace(/[.,，。！!?？~～]+$/, '')
  if (t.length > 30) t = t.slice(0, 30)
  if (t.length < 4) t = cat === 'errand' ? '帮我代取代买一件事' : '找人帮忙完成一件事'
  return t
}

export function parseSentence(text) {
  const raw = String(text || '').trim()
  const category = detectCategory(raw)
  const budget = detectBudget(raw)
  const placeInfo = detectPlace(raw)
  const timeInfo = detectTime(raw)
  const hits = []
  const catName = { errand: '代取代买', doc: '文档制作', study: '学习辅导', photo: '拍照拍摄', other: '其他' }[category]
  hits.push({ label: '类型', value: catName, key: 'category' })
  if (budget) hits.push({ label: '报酬', value: '¥' + budget, key: 'budget' })
  if (placeInfo) hits.push({ label: '地点', value: placeInfo.place, key: 'place' })
  if (timeInfo) hits.push({ label: '截止', value: timeInfo.label, key: 'time' })

  return {
    title: makeTitle(raw, category),
    desc: raw.length >= 10 ? raw : raw + '（补充具体要求、交付方式和时间）',
    category,
    budget,
    place: placeInfo ? placeInfo.place : '',
    building: placeInfo ? placeInfo.building : 'apt16',
    dateValue: timeInfo ? timeInfo.dateValue : '',
    timeValue: timeInfo ? timeInfo.timeValue : '',
    hits,
    needItemPrice: category === 'errand'
  }
}
