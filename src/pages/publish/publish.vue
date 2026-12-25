<template>
  <view class="cc-page" :class="{ 'has-side': isDesktop }">
    <SideNav v-if="isDesktop" active="publish" />
    <AppHeader title="发布订单" :back="false" />

    <view class="body">
      <!-- 草稿自动保存状态条 -->
      <view v-if="draftRestored || draftSaved" class="draft-bar">
        <text class="draft-dot"></text>
        <text class="draft-text">{{ draftRestored ? '已恢复上次未发完的草稿，可继续编辑' : '草稿已自动保存，离开也不会丢' }}</text>
      </view>

      <!-- ① 一句话发单：AI 解析入口 -->
      <view class="card ai-card">
        <view class="row between">
          <text class="label mb-0">✨ 一句话发单</text>
          <text class="tpl-hint">AI 自动填好表单</text>
        </view>
        <view class="ai-box" :class="{ 'ai-box-on': aiFocus }">
          <textarea
            class="ai-input"
            v-model="aiText"
            placeholder="例：明天下午3点帮我去菜鸟驿站取个中通，5号楼，给8块"
            placeholder-class="ai-ph"
            maxlength="120"
            @focus="aiFocus = true"
            @blur="aiFocus = false"
          />
          <view class="ai-go" :class="{ 'ai-go-off': !aiText.trim() }" @tap="parseOneSentence">
            <text class="ai-go-text">✦ 智能解析</text>
          </view>
        </view>
        <view v-if="aiHits.length" class="ai-result">
          <view class="ai-result-head">
            <text class="ai-result-badge">AI 已识别</text>
            <text class="ai-result-sub">填好了下面 {{ aiHits.length }} 项，可继续修改</text>
          </view>
          <view class="ai-chips">
            <view v-for="h in aiHits" :key="h.key" class="ai-chip">
              <text class="ai-chip-k">{{ h.label }}</text>
              <text class="ai-chip-v">{{ h.value }}</text>
            </view>
          </view>
        </view>
        <view v-else-if="aiTried" class="ai-empty">
          <text class="ai-empty-text">没识别到具体信息，直接手动填写也一样快</text>
        </view>
        <!-- 缺项主动追问：点一下补进句子并重新解析 -->
        <view v-if="aiMissing.length" class="ai-follow">
          <text class="ai-follow-label">✦ 还差这些，点一下补上：</text>
          <view class="ai-follow-chips">
            <text v-for="m in aiMissing" :key="m.key" class="ai-follow-chip" @tap="applyFollow(m)">{{ m.label }}＋{{ m.example }}</text>
          </view>
        </view>
      </view>

      <view v-if="aiSeeded" class="ai-seed">
        <text class="ai-seed-text">已根据你的一句话预填标题和描述，补全类型与截止时间即可发布</text>
      </view>

      <!-- ① 标题：放在第一位，最显眼 -->
      <view class="card card-title">
        <view class="row between">
          <text class="label mb-0">① 委托标题<text class="req">*</text></text>
          <text class="tpl-hint">{{ form.title.length }}/30</text>
        </view>
        <input
          class="input-title"
          v-model="form.title"
          placeholder="一句话说清要做什么，例：帮买一杯奶茶送到松园 3 号楼"
          placeholder-class="ph"
          maxlength="30"
          @blur="validateField('title')"
          :class="{ 'input-error': errors.title }"
        />
        <text v-if="errors.title" class="field-err">{{ errors.title }}</text>
        <text v-if="bannedHint" class="banned-tip">⚠️ 内容包含违规词「{{ bannedHint }}」，发布会失败，请先修改</text>
      </view>

      <!-- 第一步：订单类型 -->
      <view class="card">
        <view class="row between">
          <text class="label mb-0">② 选择类型<text class="req">*</text></text>
          <text class="tpl-hint">不同类型要求不同</text>
        </view>
        <view class="cats">
          <view
            v-for="c in categories"
            :key="c.key"
            class="cat"
            :class="{ 'cat-on': form.category === c.key }"
            :style="form.category === c.key ? { backgroundColor: c.color, borderColor: c.color } : {}"
            @tap="pickCategory(c.key)"
          >
            <CatIcon class="cat-emoji" :cat="c.key" :size="28" />
            <text class="cat-name">{{ c.name }}</text>
          </view>
        </view>
        <view v-if="activeCat" class="cat-tip">
          <text class="cat-tip-text">{{ catTip }}</text>
        </view>
        <text v-if="errors.category" class="field-err">{{ errors.category }}</text>
      </view>

      <!-- 常用模板 -->
      <view class="card">
        <view class="row between">
          <text class="label mb-0">常用模板</text>
          <text class="tpl-hint">点一下自动填好，可再改</text>
        </view>
        <view class="tpl-wrap">
        <scroll-view class="tpl-scroll" scroll-x :show-scrollbar="false">
          <view class="tpl-inner">
            <view v-for="t in templates" :key="t.key" class="tpl" @tap="applyTemplate(t)">
              <text class="tpl-emoji">{{ t.emoji }}</text>
              <text class="tpl-name">{{ t.name }}</text>
            </view>
          </view>
        </scroll-view>
        <view class="tpl-fade"></view>
        </view>
      </view>

      <!-- 描述 -->
      <view class="card">
        <text class="label">③ 补充描述<text class="req">*</text></text>
        <textarea
          class="textarea"
          v-model="form.desc"
          placeholder="具体做什么、有什么要求、怎么交付……写清楚更容易被接"
          placeholder-class="ph"
          maxlength="200"
          @blur="validateField('desc')"
          :class="{ 'input-error': errors.desc }"
        />
        <text v-if="errors.desc" class="field-err">{{ errors.desc }}</text>
        <text class="counter">{{ form.desc.length }}/200</text>
      </view>

      <!-- 代取类：商品价格 + 凭证 -->
      <view v-if="needItemPrice" class="card">
        <view class="row between">
          <text class="label mb-0">商品价格<text class="req">*</text></text>
          <text class="tpl-hint">上限 ¥{{ itemMax }}</text>
        </view>
        <view class="money">
          <text class="money-sign">¥</text>
          <input class="money-input" v-model="form.itemPrice" type="digit" placeholder="0" placeholder-class="ph" />
        </view>
        <text class="hint">这是商品本身的钱（奶茶、快递费等），不含给你的跑腿费</text>

        <view class="row between mt-24">
          <text class="label mb-0">凭证<text class="req">*</text></text>
          <text class="tpl-hint">订单截图 / 小票，证明商品价格</text>
        </view>
        <view v-for="(p, i) in form.proof" :key="i" class="att">
          <text class="att-icon">🧾</text>
          <text class="att-name ellipsis">{{ p.name }}</text>
          <text class="att-size">{{ p.size }}</text>
          <text class="att-del" @tap="removeProof(i)">✕</text>
        </view>
        <view class="att-add" @tap="pickProof">
          <text class="att-add-text">＋ 上传凭证</text>
        </view>
      </view>

      <!-- 报酬 -->
      <view class="card">
        <view class="row between">
          <text class="label mb-0">④ 订单报酬<text class="req">*</text></text>
          <text class="tpl-hint">上限 ¥{{ budgetMax }}</text>
        </view>
        <view class="money">
          <text class="money-sign">¥</text>
          <input class="money-input" :class="{ 'input-error': errors.budget }" v-model="form.budget" type="digit" placeholder="0" placeholder-class="ph" @blur="validateField('budget')" />
          <view class="money-quick">
            <text
              v-for="q in quickAmounts"
              :key="q"
              class="quick"
              :class="{ 'quick-on': String(form.budget) === String(q) }"
              @tap="form.budget = String(q)"
            >
              {{ q }}
            </text>
          </view>
        </view>
        <text v-if="errors.budget" class="field-err">{{ errors.budget }}</text>
        <!-- 智能定价：基于本地历史成交价给建议区间，一键采用 -->
        <view v-if="priceHint" class="price-ai">
          <view class="price-ai-l">
            <text class="price-ai-badge">✦ 智能定价</text>
            <text class="price-ai-msg">{{ priceHint.msg }}，建议 ¥{{ priceHint.min }}–{{ priceHint.max }}</text>
          </view>
          <text class="price-ai-btn" @tap="applyPrice">{{ activeCat ? activeCat.name : '通用' }}参考 ¥{{ priceHint.suggest }} · 采用</text>
        </view>
        <view class="deposit-tip">
          <text class="deposit-tip-text">
            💰 接单人需缴纳 {{ depositPreview }} 元押金（不低于 {{ depositMin }} 元且不低于订单报酬），验收通过后全额返还
          </text>
        </view>
      </view>

      <!-- 地点与时间 -->
      <view class="card">
        <text class="label">⑤ 交付地点<text class="req">*</text></text>
        <input
          class="input"
          v-model="form.place"
          placeholder="例：1-6号学生公寓楼下 / 教学楼 / 两江餐厅"
          placeholder-class="ph"
          maxlength="30"
          @blur="validateField('place')"
          :class="{ 'input-error': errors.place }"
        />
        <text v-if="errors.place" class="field-err">{{ errors.place }}</text>

        <text class="label mt-24">所在楼栋</text>
        <scroll-view class="bd-scroll" scroll-x :show-scrollbar="false">
          <view class="bd-inner">
            <view
              v-for="b in buildings"
              :key="b.key"
              class="bd"
              :class="{ 'bd-on': form.building === b.key }"
              @tap="form.building = b.key"
            >
              <text class="bd-text" :class="{ 'bd-text-on': form.building === b.key }">{{ b.short }}</text>
            </view>
          </view>
        </scroll-view>

        <text class="label mt-24">截止时间<text class="req">*</text></text>
        <view class="time-row">
          <picker mode="date" :value="dateValue" :start="todayStr" @change="onDateChange">
            <view class="picker">{{ dateValue || '选择日期' }}</view>
          </picker>
          <picker mode="time" :value="timeValue" @change="onTimeChange">
            <view class="picker">{{ timeValue || '选择时间' }}</view>
          </picker>
        </view>
        <text v-if="deadlineTip" class="deadline-tip">{{ deadlineTip }}</text>
      </view>

      <!-- 更多设置：默认收起，减少干扰 -->
      <view class="card">
        <view class="row between" @tap="showMore = !showMore">
          <text class="label mb-0">更多设置（选填）</text>
          <text class="more-toggle">{{ showMore ? '收起 ▲' : '加急 / 匿名 / 附件 ▼' }}</text>
        </view>

        <view v-if="showMore" class="more-body">
          <view class="row between mt-24">
            <view class="col">
              <text class="label mb-4">标记为加急</text>
              <text class="t-tiny">加急订单会在列表中优先展示</text>
            </view>
            <switch :checked="form.urgent" color="#FF8A3D" @change="onUrgent" />
          </view>

          <view class="row between mt-24">
            <view class="col">
              <text class="label mb-4">匿名发布</text>
              <text class="t-tiny">大厅里不显示你的昵称和信誉分</text>
            </view>
            <switch :checked="form.anonymous" color="#7C5CFF" @change="onAnonymous" />
          </view>

          <view class="row between mt-24">
            <text class="label mb-0">附件</text>
            <text class="tpl-hint">参考文件、素材、初稿</text>
          </view>
          <view v-for="(a, i) in form.attachments" :key="i" class="att">
            <text class="att-icon">📎</text>
            <text class="att-name ellipsis">{{ a.name }}</text>
            <text class="att-size">{{ a.size }}</text>
            <text class="att-del" @tap="removeAtt(i)">✕</text>
          </view>
          <view class="att-add" @tap="pickFile">
            <text class="att-add-text">＋ 添加附件</text>
          </view>
        </view>
      </view>

      <view class="rule-tip" @tap="goRules">
        <text class="rule-tip-text">⚠️ 禁止发布代考、代写论文、代刷课等违规委托，含违规词将被直接拦截</text>
      </view>

      <!-- 发布前一键体检：逐项检查完整度与报酬合理性 -->
      <view class="check-card">
        <view class="check-head" @tap="aiCheckOpen = !aiCheckOpen">
          <view class="check-head-l">
            <text class="check-badge">✦ 发布体检</text>
            <text class="check-summary">{{ publishCheck.allOk ? '全部通过，可以发布' : '通过 ' + publishCheck.passed + '/' + publishCheck.total + ' 项，点开看补全建议' }}</text>
          </view>
          <text class="check-arrow">{{ aiCheckOpen ? '收起' : '展开' }} {{ aiCheckOpen ? '⌃' : '⌄' }}</text>
        </view>
        <view v-if="aiCheckOpen" class="check-list">
          <view v-for="it in publishCheck.items" :key="it.key" class="check-item" :class="{ 'check-item-ok': it.ok }">
            <text class="check-ico">{{ it.ok ? '✓' : '!' }}</text>
            <view class="check-body">
              <text class="check-label">{{ it.label }}</text>
              <text class="check-tip">{{ it.tip }}</text>
            </view>
            <text v-if="!it.ok && it.fixLabel" class="check-fix" @tap="applyCheckFix(it)">{{ it.fixLabel }}</text>
          </view>
        </view>
      </view>

      <!-- 发布按钮随内容一起滚动（不再固定置底） -->
      <view class="submit-inline">
        <view class="btn btn-primary btn-block" :class="{ 'btn-disabled': !canSubmit }" @tap="submit">
          发布订单
        </view>
      </view>
    </view>

    <TabBar v-if="!isDesktop" active="publish" />
  </view>
</template>

<script>
import AppHeader from '../../components/AppHeader.vue'
import SideNav from '../../components/SideNav.vue'
import TabBar from '../../components/TabBar.vue'
import CatIcon from '../../components/CatIcon.vue'
import {
  BUILDINGS,
  BUDGET_MAX,
  ITEM_PRICE_MAX,
  DEPOSIT_MIN,
  requiredDeposit
} from '../../utils/constants.js'
import { pickFiles, formatSize } from '../../utils/file.js'
import {
  listCategories,
  categoryOf,
  createTask,
  currentUser,
  guardLogin,
  checkBanned,
  needStudentId
} from '../../utils/store.js'
import { isDesktopNow } from '../../utils/device.js'
import { parseSentence } from '../../utils/nlp.js'
import { priceSuggest, checkPublish } from '../../utils/ai-assist.js'
import { listTasks } from '../../utils/store.js'
import { toastSuccess, toastError, toastInfo, haptic } from '../../utils/feedback.js'

function pad(n) {
  return n < 10 ? '0' + n : String(n)
}

const TEMPLATES = [
  {
    key: 'drink',
    emoji: '🧋',
    name: '代买奶茶',
    category: 'errand',
    title: '帮买一杯奶茶送到宿舍楼下',
    desc: '一食堂二楼那家，四季春玛奇朵，少冰三分糖，送到楼下就行。',
    place: '第一学生食堂',
    building: 'canteen1',
    budget: 8,
    itemPrice: 18
  },
  {
    key: 'parcel',
    emoji: '📦',
    name: '代取快递',
    category: 'errand',
    title: '帮取两个快递，驿站到宿舍楼',
    desc: '两个中等大小的箱子，不重。取件码私聊发你，送到宿舍楼下就行，我下来接。',
    place: '1号门（学校进出口）',
    building: 'gate1',
    budget: 8,
    itemPrice: 1
  },
  {
    key: 'ppt',
    emoji: '📄',
    name: 'PPT 美化',
    category: 'doc',
    title: '课程结课 PPT 美化，20 页左右',
    desc: '内容已经做好了，只是排版比较丑。需要统一配色、加图示，做成能直接讲的版本。',
    place: '教学楼',
    building: 'teach',
    budget: 60
  },
  {
    key: 'tutor',
    emoji: '📚',
    name: '求辅导',
    category: 'study',
    title: '高数期末复习求辅导两小时',
    desc: '高数期末快到了，想找人帮梳理一遍重点题型，最好能带着做两套真题，图书馆或自习室都行。',
    place: '教学楼',
    building: 'teach',
    budget: 80
  },
  {
    key: 'photo',
    emoji: '📷',
    name: '求拍照',
    category: 'photo',
    title: '毕业照跟拍，校园内半天',
    desc: '想拍一组生活化的毕业照，不用太正式，主要要会抓拍。相机我可以借到。',
    place: '玫瑰花苑',
    building: 'rose',
    budget: 150
  }
]

export default {
  components: { AppHeader, SideNav, TabBar, CatIcon },
  data() {
    const now = new Date()
    const later = new Date(now.getTime() + 3 * 3600 * 1000)
    return {
      isDesktop: false,
      aiSeeded: false,
      aiText: '',
      aiFocus: false,
      aiHits: [],
      aiTried: false,
      showMore: false,
      categories: [],
      buildings: BUILDINGS,
      templates: TEMPLATES,
      budgetMax: BUDGET_MAX,
      itemMax: ITEM_PRICE_MAX,
      depositMin: DEPOSIT_MIN,
      quickAmounts: [5, 10, 20, 50, 100],
      errors: {},
      draftSaved: false,
      draftRestored: false,
      // 本地 AI 提效：定价建议 / 发布体检 / 一句话追问
      aiPrice: null,
      aiCheck: null,
      aiCheckOpen: false,
      aiMissing: [],
      allTasks: [],
      form: {
        title: '',
        category: '',
        desc: '',
        budget: '',
        itemPrice: '',
        proof: [],
        place: '',
        building: 'apt16',
        urgent: false,
        anonymous: false,
        attachments: []
      },
      dateValue: `${later.getFullYear()}-${pad(later.getMonth() + 1)}-${pad(later.getDate())}`,
      timeValue: `${pad(later.getHours())}:${pad(later.getMinutes())}`,
      todayStr: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
    }
  },
  computed: {
    activeCat() {
      return this.form.category ? categoryOf(this.form.category) : null
    },
    bannedHint() {
      // 实时提示：标题或描述里出现违规词就提前警告（最终由系统在提交时拦截）
      return checkBanned(`${this.form.title} ${this.form.desc}`)
    },
    needItemPrice() {
      return !!(this.activeCat && this.activeCat.needItemPrice)
    },
    catTip() {
      if (!this.activeCat) return ''
      return this.needItemPrice
        ? '代取代买类：需填写商品价格（≤200 元）并上传凭证，证明这笔钱是买东西花的'
        : '该类订单不需要填写商品价格，只填订单报酬即可'
    },
    depositPreview() {
      return requiredDeposit(this.form.budget || 0)
    },
    priceHint() {
      return priceSuggest(this.allTasks, this.form.category)
    },
    publishCheck() {
      return checkPublish(this.form, this.deadlineTs, this.allTasks)
    },
    deadlineTs() {
      if (!this.dateValue || !this.timeValue) return 0
      const d = new Date(this.dateValue.replace(/-/g, '/') + ' ' + this.timeValue + ':00')
      const ts = d.getTime()
      return isNaN(ts) ? 0 : ts
    },
    deadlineTip() {
      if (!this.deadlineTs) return ''
      if (this.deadlineTs < Date.now()) return '截止时间已经过去了，换一个吧'
      return ''
    },
    canSubmit() {
      const f = this.form
      const base =
        !!f.category &&
        f.title.trim().length >= 4 &&
        f.desc.trim().length >= 10 &&
        f.place.trim().length >= 2 &&
        this.deadlineTs > Date.now() &&
        Number(f.budget) > 0 &&
        Number(f.budget) <= BUDGET_MAX
      if (!base) return false
      if (this.needItemPrice) {
        return Number(f.itemPrice) > 0 && Number(f.itemPrice) <= ITEM_PRICE_MAX && f.proof.length > 0
      }
      return true
    }
  },
  watch: {
    form: {
      deep: true,
      handler() { this.saveDraft() }
    },
    dateValue() { this.saveDraft() },
    timeValue() { this.saveDraft() }
  },
  onLoad(options) {
    this.isDesktop = isDesktopNow()
    if (!guardLogin()) return
    this.categories = listCategories()
    try { this.allTasks = listTasks({ audit: 'approved' }) } catch (e) { this.allTasks = [] }

    // 从大厅 AI 输入框 / 意图胶囊带过来的一句话，直接预填
    const raw = options && options.text ? options.text : ''
    let seed = ''
    try {
      seed = decodeURIComponent(String(raw || '')).trim()
    } catch (e) {
      seed = String(raw || '').trim()
    }
    if (seed) {
      this.form.title = seed.slice(0, 30)
      this.form.desc =
        seed.length >= 10 ? seed : seed + '（补充具体要求、交付方式和时间）'
      this.aiSeeded = true
    } else {
      // 草稿自动恢复：上次没发完的内容还在
      try {
        const raw = uni.getStorageSync('cc_publish_draft')
        if (raw) {
          const d = JSON.parse(raw)
          if (d && d.form) {
            Object.keys(this.form).forEach((k) => {
              if (d.form[k] !== undefined && k !== 'proof' && k !== 'attachments') {
                this.form[k] = d.form[k]
              }
            })
            if (d.dateValue) this.dateValue = d.dateValue
            if (d.timeValue) this.timeValue = d.timeValue
            this.draftRestored = true
          }
        }
      } catch (e) {}
    }
  },
  methods: {
    // 草稿自动保存：防抖写入，输入中断也不丢
    saveDraft() {
      const f = this.form
      const hasContent = f.title || f.desc || f.budget || f.place || f.category
      if (!hasContent) {
        try { uni.removeStorageSync('cc_publish_draft') } catch (e) {}
        return
      }
      clearTimeout(this._draftTimer)
      this._draftTimer = setTimeout(() => {
        try {
          uni.setStorageSync('cc_publish_draft', JSON.stringify({
            form: {
              title: f.title, category: f.category, desc: f.desc,
              budget: f.budget, itemPrice: f.itemPrice, place: f.place,
              building: f.building, urgent: f.urgent, anonymous: f.anonymous
            },
            dateValue: this.dateValue,
            timeValue: this.timeValue,
            at: Date.now()
          }))
          this.draftSaved = true
        } catch (e) {}
      }, 350)
    },
    // 一句话发单：本地解析，抽取类型/报酬/地点/时间并回填表单
    parseOneSentence() {
      const text = String(this.aiText || '').trim()
      if (!text) {
        toastInfo('先写一句你想做的事')
        return
      }
      const r = parseSentence(text)
      // 回填表单
      this.form.title = r.title
      this.form.desc = r.desc
      if (r.category) this.pickCategory(r.category)
      if (r.budget) this.form.budget = r.budget
      if (r.place) this.form.place = r.place
      if (r.building) this.form.building = r.building
      if (r.dateValue) this.dateValue = r.dateValue
      if (r.timeValue) this.timeValue = r.timeValue
      // 清掉旧校验错误
      this.errors = {}
      this.aiHits = r.hits
      this.aiTried = true
      this.aiSeeded = true
      // 缺项主动追问：把没识别到的关键要素列出来，点一下补进句子
      const miss = []
      if (!r.category || r.category === 'other') miss.push({ key: 'category', label: '类型', example: '取快递' })
      if (!r.budget) miss.push({ key: 'budget', label: '报酬', example: '给8块' })
      if (!r.place) miss.push({ key: 'place', label: '地点', example: '5号楼' })
      if (!r.dateValue) miss.push({ key: 'time', label: '截止', example: '今天下午6点' })
      this.aiMissing = miss
      haptic(12)
      toastSuccess('已识别并填好 ' + r.hits.length + ' 项')
    },
    applyFollow(m) {
      const base = String(this.aiText || '').trim()
      this.aiText = (base ? base.replace(/[，。,.\s]+$/, '') + '，' : '') + m.example
      this.parseOneSentence()
    },
    applyPrice() {
      if (!this.priceHint) return
      this.form.budget = String(this.priceHint.suggest)
      this.$set(this.errors, 'budget', '')
      haptic('light')
      toastSuccess('已采用建议报酬 ¥' + this.priceHint.suggest)
    },
    applyCheckFix(it) {
      if (!it.fix) return
      if (it.key === 'title') this.form.title = it.fix
      else if (it.key === 'desc') this.form.desc = it.fix
      else if (it.key === 'budget') this.form.budget = it.fix
      haptic('light')
      toastInfo('已补全，可继续修改')
    },
    pickCategory(key) {
      this.$set(this.errors, 'category', '')
      this.form.category = key
      const c = categoryOf(key)
      if (!c.needItemPrice) {
        this.form.itemPrice = ''
        this.form.proof = []
      }
    },
    applyTemplate(t) {
      this.form.title = t.title
      this.form.category = t.category
      this.form.desc = t.desc
      this.form.place = t.place
      this.form.building = t.building || this.form.building
      this.form.budget = String(t.budget)
      this.form.itemPrice = t.itemPrice ? String(t.itemPrice) : ''
      this.form.proof = []
      uni.showToast({
        title: t.itemPrice ? `已填入模板，记得上传凭证` : `已填入「${t.name}」模板`,
        icon: 'none'
      })
    },
    onDateChange(e) {
      this.dateValue = e.detail.value
    },
    onTimeChange(e) {
      this.timeValue = e.detail.value
    },
    onUrgent(e) {
      this.form.urgent = e.detail.value
    },
    onAnonymous(e) {
      this.form.anonymous = e.detail.value
    },
    async pickProof() {
      const files = await pickFiles({ count: 3 })
      if (!files.length) return
      files.forEach((f) => {
        this.form.proof.push({ name: f.name, size: formatSize(f.size) })
      })
    },
    removeProof(i) {
      this.form.proof.splice(i, 1)
    },
    async pickFile() {
      const files = await pickFiles({ count: 3 })
      if (!files.length) return
      files.forEach((f) => {
        this.form.attachments.push({
          name: f.name,
          size: formatSize(f.size),
          type: f.isImage ? 'image' : 'file'
        })
      })
    },
    removeAtt(i) {
      this.form.attachments.splice(i, 1)
    },
    goRules() {
      uni.navigateTo({ url: '/pages/rules/rules' })
    },
    submit() {
      const me = currentUser()
      if (needStudentId(me)) {
        uni.showModal({
          title: '请先完成学生认证',
          content: '未完成学生认证只能浏览，认证通过后才能发布委托。',
          confirmText: '去认证',
          success: (res) => {
            if (res.confirm) uni.navigateTo({ url: '/pages/verify/verify' })
          }
        })
        return
      }
      if (!this.checkAll()) {
        const n = Object.keys(this.errors).length
        toastInfo(`还有 ${n} 项没填完，已标出`)
        this.$nextTick(() => {
          const el = document.querySelector('.input-error')
          if (el && el.scrollIntoView) el.scrollIntoView({ behavior: 'smooth', block: 'center' })
          else uni.pageScrollTo({ scrollTop: 0, duration: 200 })
        })
        return
      }
      const f = this.form
      // 违规内容由系统（store.createTask）统一检测：命中则不发布并发整改通知
      const r = createTask({
        title: f.title.trim(),
        desc: f.desc.trim(),
        category: f.category,
        budget: Number(f.budget),
        itemPrice: Number(f.itemPrice) || 0,
        proof: f.proof,
        place: f.place.trim(),
        building: f.building,
        deadline: this.deadlineTs,
        urgent: f.urgent,
        anonymous: f.anonymous,
        attachments: f.attachments
      })
      if (!r.ok) {
        if (r.banned) {
          uni.showModal({
            title: '发布被拦截',
            content: `内容包含违规词「${r.banned}」，系统已拦截并给你发送了整改通知。请修改标题或描述后重新发布。`,
            showCancel: false,
            confirmText: '去整改'
          })
        } else {
          toastError(r.msg)
        }
        return
      }
      // 记住刚发布的单，回大厅后高亮 + 轻触感 + 成功提示
      try {
        uni.setStorageSync('cc_just_published', r.task && r.task.id)
        uni.removeStorageSync('cc_publish_draft')
      } catch (e) {}
      this.draftSaved = false
      haptic('success')
      toastSuccess(r.msg)
      setTimeout(() => {
        const pages = getCurrentPages()
        if (pages.length > 1) uni.navigateBack({ delta: 1 })
        else uni.reLaunch({ url: '/pages/hall/hall' })
      }, 600)
    },
    /* 字段级校验：失焦即对单个字段给红字提示，文案说「怎么改」 */
    validateField(field) {
      const f = this.form
      let msg = ''
      if (field === 'title') {
        const n = f.title.trim().length
        if (!n) msg = '写个标题，让人一眼知道要帮你做什么'
        else if (n < 4) msg = '再写详细一点（至少 4 个字）'
      } else if (field === 'desc') {
        const n = f.desc.trim().length
        if (!n) msg = '补充一下具体要求和交付方式'
        else if (n < 10) msg = '再多写几句（至少 10 个字），更容易被接'
      } else if (field === 'budget') {
        const b = Number(f.budget)
        if (!f.budget || !(b > 0)) msg = '填一下报酬，1 元以上'
        else if (b > BUDGET_MAX) msg = `报酬请在 1–${BUDGET_MAX} 元之间`
      } else if (field === 'place') {
        if (f.place.trim().length < 2) msg = '写清楚在哪交付，比如「松园 3 号楼楼下」'
      }
      this.$set(this.errors, field, msg)
      return !msg
    },
    checkAll() {
      if (!this.form.category) this.$set(this.errors, 'category', '先选一个订单类型')
      ;['title', 'desc', 'budget', 'place'].forEach((k) => this.validateField(k))
      return Object.keys(this.errors).every((k) => !this.errors[k])
    },
    hint() {
      const f = this.form
      if (!f.category) return '先选一个订单类型'
      if (f.title.trim().length < 4) return '标题至少 4 个字'
      if (f.desc.trim().length < 10) return '描述至少 10 个字'
      if (!(Number(f.budget) > 0)) return '填一下订单报酬'
      if (Number(f.budget) > BUDGET_MAX) return `报酬不能超过 ${BUDGET_MAX} 元`
      if (this.needItemPrice && !(Number(f.itemPrice) > 0)) return '代取代买类要填商品价格'
      if (this.needItemPrice && Number(f.itemPrice) > ITEM_PRICE_MAX) return `商品价格不能超过 ${ITEM_PRICE_MAX} 元`
      if (this.needItemPrice && !f.proof.length) return '代取代买类要上传凭证'
      if (f.place.trim().length < 2) return '填一下交付地点'
      if (!(this.deadlineTs > Date.now())) return '截止时间要晚于现在'
      return '还有信息没填完'
    }
  }
}
</script>

<style scoped>
.body {
  padding: 24rpx 32rpx 200rpx;
}
.ai-card {
  background: linear-gradient(135deg, #F5F3FF 0%, #EFF6FF 100%);
  border: 2rpx solid #DDD6FE;
  box-shadow: 0 10rpx 30rpx rgba(124, 92, 255, 0.10);
}
.ai-box {
  margin-top: 20rpx;
  background-color: var(--card);
  border: 2rpx solid #E5E7EB;
  border-radius: 20rpx;
  padding: 20rpx;
  transition: border-color 160ms ease, box-shadow 160ms ease;
}
.ai-box-on {
  border-color: #7C5CFF;
  box-shadow: 0 0 0 4rpx rgba(124, 92, 255, 0.10);
}
.ai-input {
  width: 100%;
  min-height: 120rpx;
  font-size: 28rpx;
  color: var(--ink);
  line-height: 1.6;
}
.ai-ph {
  color: #A7ACBB;
}
.ai-go {
  margin-top: 16rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  height: 72rpx;
  border-radius: 16rpx;
  background: linear-gradient(90deg, #7C5CFF 0%, #4C6FFF 100%);
  box-shadow: 0 8rpx 20rpx rgba(124, 92, 255, 0.28);
  transition: transform 100ms ease, filter 100ms ease;
}
.ai-go:active {
  transform: scale(0.98);
  filter: brightness(0.96);
}
.ai-go-off {
  opacity: 0.5;
}
.ai-go-text {
  font-size: 28rpx;
  font-weight: 700;
  color: #ffffff;
  letter-spacing: 1rpx;
}
.ai-result {
  margin-top: 20rpx;
  background-color: var(--card);
  border-radius: 16rpx;
  padding: 20rpx;
}
.ai-result-head {
  display: flex;
  align-items: center;
  margin-bottom: 16rpx;
}
.ai-result-badge {
  font-size: 22rpx;
  font-weight: 700;
  color: #ffffff;
  background-color: #21C7A8;
  border-radius: 10rpx;
  padding: 6rpx 14rpx;
}
.ai-result-sub {
  font-size: 22rpx;
  color: var(--ink-3);
  margin-left: 16rpx;
}
.ai-chips {
  display: flex;
  flex-direction: row;
  flex-wrap: wrap;
}
.ai-chip {
  display: flex;
  flex-direction: row;
  align-items: center;
  background-color: var(--line);
  border-radius: 12rpx;
  padding: 10rpx 16rpx;
  margin: 0 12rpx 12rpx 0;
}
.ai-chip-k {
  font-size: 22rpx;
  color: #9CA3AF;
  margin-right: 10rpx;
}
.ai-chip-v {
  font-size: 24rpx;
  font-weight: 600;
  color: var(--ink);
}
.ai-empty {
  margin-top: 16rpx;
}
.ai-empty-text {
  font-size: 22rpx;
  color: var(--ink-3);
  line-height: 1.5;
}
.draft-bar {
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: 12rpx;
  background-color: var(--card);
  border: 2rpx solid var(--line);
  border-radius: 16rpx;
  padding: 14rpx 20rpx;
  margin-bottom: 18rpx;
}
.draft-dot {
  width: 12rpx;
  height: 12rpx;
  border-radius: 50%;
  background-color: #10B981;
  flex: none;
}
.draft-text {
  font-size: 23rpx;
  color: var(--ink-3);
}

/* 一句话发单·缺项追问 */
.ai-follow {
  margin-top: 16rpx;
  padding-top: 14rpx;
  border-top: 2rpx dashed var(--line);
}
.ai-follow-label {
  display: block;
  font-size: 23rpx;
  color: var(--ink-3);
  margin-bottom: 10rpx;
}
.ai-follow-chips {
  display: flex;
  flex-direction: row;
  flex-wrap: wrap;
  gap: 10rpx;
}
.ai-follow-chip {
  font-size: 22rpx;
  color: #4C6FFF;
  background-color: var(--primary-soft);
  border: 2rpx solid #BFDBFE;
  border-radius: 999rpx;
  padding: 8rpx 18rpx;
}
.ai-follow-chip:active {
  transform: scale(0.96);
}

/* 智能定价 */
.price-ai {
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10rpx;
  margin-top: 14rpx;
  padding: 14rpx 18rpx;
  background-color: #F0FDF9;
  border: 2rpx solid #BBF7D0;
  border-radius: 14rpx;
}
.price-ai-l {
  display: flex;
  flex-direction: row;
  align-items: center;
  flex-wrap: wrap;
  gap: 10rpx;
}
.price-ai-badge {
  font-size: 21rpx;
  font-weight: 700;
  color: #0F9D7F;
  background-color: #D1FAE5;
  border-radius: 8rpx;
  padding: 4rpx 12rpx;
  flex: none;
}
.price-ai-msg {
  font-size: 22rpx;
  color: #0F766E;
  line-height: 1.45;
}
.price-ai-btn {
  font-size: 22rpx;
  font-weight: 700;
  color: #ffffff;
  background-color: #10B981;
  border-radius: 999rpx;
  padding: 8rpx 18rpx;
  flex: none;
}
.price-ai-btn:active {
  transform: scale(0.96);
}

/* 发布前一键体检 */
.check-card {
  background-color: var(--card);
  border: 2rpx solid var(--line);
  border-radius: 18rpx;
  padding: 20rpx 22rpx;
  margin-bottom: 20rpx;
}
.check-head {
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
}
.check-head-l {
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: 12rpx;
  flex-wrap: wrap;
}
.check-badge {
  font-size: 22rpx;
  font-weight: 700;
  color: #4C6FFF;
  background-color: var(--primary-soft);
  border-radius: 10rpx;
  padding: 6rpx 14rpx;
  flex: none;
}
.check-summary {
  font-size: 23rpx;
  color: var(--ink-3);
}
.check-arrow {
  font-size: 22rpx;
  color: #4C6FFF;
  flex: none;
}
.check-list {
  margin-top: 16rpx;
  padding-top: 8rpx;
  border-top: 2rpx solid var(--line);
}
.check-item {
  display: flex;
  flex-direction: row;
  align-items: center;
  padding: 14rpx 0;
  border-bottom: 2rpx solid var(--line);
}
.check-item:last-child {
  border-bottom: none;
}
.check-ico {
  width: 36rpx;
  height: 36rpx;
  line-height: 36rpx;
  text-align: center;
  border-radius: 50%;
  font-size: 22rpx;
  font-weight: 700;
  color: #D97706;
  background-color: #FEF3C7;
  margin-right: 14rpx;
  flex: none;
}
.check-item-ok .check-ico {
  color: #059669;
  background-color: #D1FAE5;
}
.check-body {
  flex: 1;
  min-width: 0;
}
.check-label {
  display: block;
  font-size: 25rpx;
  font-weight: 600;
  color: var(--ink);
}
.check-tip {
  display: block;
  font-size: 22rpx;
  color: var(--ink-3);
  margin-top: 4rpx;
  line-height: 1.45;
}
.check-fix {
  font-size: 21rpx;
  font-weight: 700;
  color: #4C6FFF;
  background-color: var(--primary-soft);
  border-radius: 999rpx;
  padding: 8rpx 16rpx;
  margin-left: 12rpx;
  flex: none;
}
.check-fix:active {
  transform: scale(0.96);
}

.ai-seed {
  background-color: #EFF6FF;
  border: 2rpx solid #BFDBFE;
  border-radius: 16rpx;
  padding: 18rpx 20rpx;
  margin-bottom: 20rpx;
}
.ai-seed-text {
  font-size: 24rpx;
  color: #2563EB;
  line-height: 1.5;
}
.card {
  background-color: var(--card);
  border-radius: 28rpx;
  padding: 28rpx;
  margin-bottom: 20rpx;
  box-shadow: 0 8rpx 28rpx rgba(76, 111, 255, 0.07);
}
/* 标题卡：放在第一位，加边框和投影强调「先填这里」 */
.card-title {
  border: 2rpx solid #c9d5ff;
  box-shadow: 0 14rpx 32rpx -14rpx rgba(76, 111, 255, 0.3), 0 8rpx 28rpx rgba(76, 111, 255, 0.07);
}
.field-err {
  display: block;
  font-size: 21rpx;
  color: #e5484d;
  margin-top: 10rpx;
  line-height: 1.4;
}
.input-error {
  border-color: #e5484d !important;
}
.banned-tip {
  display: block;
  margin-top: 12rpx;
  font-size: 21rpx;
  color: #e0574f;
  line-height: 1.5;
}
.more-toggle {
  font-size: 21rpx;
  color: #4c6fff;
}
.more-body {
  margin-top: 8rpx;
}
.label {
  display: block;
  font-size: 26rpx;
  font-weight: 700;
  color: var(--ink);
  margin-bottom: 18rpx;
}
.mb-0 {
  margin-bottom: 0;
}
.mb-4 {
  margin-bottom: 4rpx;
}
.req {
  color: #f04a4a;
  margin-left: 6rpx;
}
.input-title {
  font-size: 32rpx;
  font-weight: 600;
  color: var(--ink);
  height: 72rpx;
  line-height: 72rpx;
}
.input {
  font-size: 28rpx;
  color: var(--ink);
  height: 72rpx;
  line-height: 72rpx;
  background-color: var(--bg);
  border-radius: 16rpx;
  padding: 0 20rpx;
  box-sizing: border-box;
}
.ph {
  color: var(--ink-4);
  font-size: 27rpx;
  font-weight: 400;
}
.counter {
  display: block;
  text-align: right;
  font-size: 20rpx;
  color: var(--ink-4);
  margin-top: 8rpx;
}
.tpl-hint {
  font-size: 21rpx;
  color: var(--ink-3);
}
.tpl-wrap {
  position: relative;
}
.tpl-scroll {
  width: 100%;
  white-space: nowrap;
  margin-top: 18rpx;
}
/* 右边缘渐隐：提示这一行还能往左滑，不再被硬生生裁断 */
.tpl-fade {
  position: absolute;
  right: -8rpx;
  top: 0;
  bottom: 0;
  width: 64rpx;
  pointer-events: none;
  background: linear-gradient(90deg, rgba(255, 255, 255, 0), var(--card) 88%);
}
.tpl-inner {
  display: flex;
  flex-direction: row;
  align-items: center;
}
.tpl {
  display: flex;
  flex-direction: row;
  align-items: center;
  height: 64rpx;
  padding: 0 22rpx;
  margin-right: 14rpx;
  border-radius: 999rpx;
  background-color: var(--bg);
  flex-shrink: 0;
}
.tpl:active {
  background-color: #e8ecfa;
}
.tpl-emoji {
  font-size: 24rpx;
  margin-right: 8rpx;
}
.tpl-name {
  font-size: 24rpx;
  font-weight: 600;
  color: var(--ink-2);
  white-space: nowrap;
}
.cats {
  display: flex;
  flex-direction: row;
  flex-wrap: wrap;
  margin-top: 18rpx;
}
.cat {
  display: flex;
  flex-direction: row;
  align-items: center;
  height: 68rpx;
  padding: 0 24rpx;
  margin-right: 14rpx;
  margin-bottom: 14rpx;
  border-radius: 999rpx;
  border: 2rpx solid var(--line);
  background-color: var(--card);
}
.cat-on {
  box-shadow: 0 8rpx 20rpx rgba(76, 111, 255, 0.2);
}
.cat-emoji {
  color: var(--ink-2);
  margin-right: 8rpx;
}
.cat-on .cat-emoji {
  color: #ffffff;
}
.cat-name {
  font-size: 25rpx;
  font-weight: 600;
  color: var(--ink-2);
}
.cat-on .cat-name {
  color: #ffffff;
}
.cat-tip {
  margin-top: 6rpx;
  background-color: var(--bg);
  border-radius: 14rpx;
  padding: 16rpx 18rpx;
}
.cat-tip-text {
  font-size: 21rpx;
  color: var(--ink-3);
  line-height: 1.5;
}
.textarea {
  width: 100%;
  min-height: 160rpx;
  font-size: 27rpx;
  color: var(--ink);
  line-height: 1.65;
  background-color: var(--bg);
  border-radius: 16rpx;
  padding: 20rpx;
  box-sizing: border-box;
}
.money {
  display: flex;
  flex-direction: row;
  align-items: center;
  margin-top: 18rpx;
}
.money-sign {
  font-size: 40rpx;
  font-weight: 700;
  color: #ff8a3d;
  margin-right: 8rpx;
}
.money-input {
  width: 160rpx;
  font-size: 44rpx;
  font-weight: 700;
  color: #ff8a3d;
}
.money-quick {
  display: flex;
  flex-direction: row;
  align-items: center;
  margin-left: auto;
}
.quick {
  font-size: 22rpx;
  color: var(--ink-3);
  background-color: #f5f6fa;
  padding: 8rpx 16rpx;
  border-radius: 999rpx;
  margin-left: 8rpx;
  font-weight: 600;
}
.quick-on {
  background-color: var(--accent-soft);
  color: #ff8a3d;
}
.hint {
  display: block;
  font-size: 20rpx;
  color: var(--ink-4);
  margin-top: 10rpx;
  line-height: 1.5;
}
.deposit-tip {
  margin-top: 20rpx;
  background-color: var(--primary-soft);
  border-radius: 14rpx;
  padding: 16rpx 18rpx;
}
.deposit-tip-text {
  font-size: 21rpx;
  color: #4c6fff;
  line-height: 1.5;
}
.bd-scroll {
  width: 100%;
  white-space: nowrap;
}
.bd-inner {
  display: flex;
  flex-direction: row;
  align-items: center;
}
.bd {
  height: 56rpx;
  padding: 0 22rpx;
  margin-right: 12rpx;
  border-radius: 12rpx;
  background-color: #f5f6fa;
  display: flex;
  align-items: center;
  flex-shrink: 0;
}
.bd-on {
  background-color: var(--primary-soft);
}
.bd-text {
  font-size: 23rpx;
  color: var(--ink-3);
  font-weight: 600;
}
.bd-text-on {
  color: #4c6fff;
}
.time-row {
  display: flex;
  flex-direction: row;
}
.picker {
  height: 72rpx;
  line-height: 72rpx;
  background-color: var(--bg);
  border-radius: 16rpx;
  padding: 0 24rpx;
  font-size: 26rpx;
  color: var(--ink);
  font-weight: 600;
  margin-right: 16rpx;
}
.deadline-tip {
  display: block;
  font-size: 21rpx;
  color: #f04a4a;
  margin-top: 10rpx;
}
.att {
  display: flex;
  flex-direction: row;
  align-items: center;
  background-color: var(--bg);
  border-radius: 14rpx;
  padding: 16rpx 18rpx;
  margin-top: 12rpx;
}
.att-icon {
  font-size: 24rpx;
  margin-right: 10rpx;
}
.att-name {
  flex: 1;
  font-size: 24rpx;
  color: var(--ink-2);
}
.att-size {
  font-size: 19rpx;
  color: var(--ink-4);
  margin-left: 12rpx;
}
.att-del {
  font-size: 22rpx;
  color: var(--ink-4);
  padding: 6rpx 10rpx;
}
.att-add {
  margin-top: 14rpx;
  height: 72rpx;
  border: 2rpx dashed #d8dcea;
  border-radius: 14rpx;
  display: flex;
  align-items: center;
  justify-content: center;
}
.att-add-text {
  font-size: 24rpx;
  color: var(--ink-3);
}
.rule-tip {
  background-color: var(--accent-soft);
  border-radius: 16rpx;
  padding: 20rpx;
  margin-bottom: 20rpx;
}
.rule-tip-text {
  font-size: 22rpx;
  color: #a8621f;
  line-height: 1.5;
}
.submit-inline {
  margin-top: 12rpx;
  margin-bottom: 20rpx;
}
</style>
