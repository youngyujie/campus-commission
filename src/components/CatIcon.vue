<template>
  <!-- #ifdef H5 -->
  <view class="cat-icon" :style="{ width: size + 'rpx', height: size + 'rpx' }" v-html="svg"></view>
  <!-- #endif -->
  <!-- #ifndef H5 -->
  <text class="cat-icon-emoji" :style="{ fontSize: size + 'rpx' }">{{ emoji }}</text>
  <!-- #endif -->
</template>

<script>
// 分类图标：统一线性 SVG（H5 用内联 SVG，其它端回退 emoji）
// 颜色跟随父级 color，选中态反白只需要改文字颜色即可
const PATHS = {
  errand:
    '<path d="M21 8l-9-5-9 5v8l9 5 9-5V8z"/><path d="M3.3 7.7L12 12.5l8.7-4.8"/><path d="M12 12.5V21"/>',
  doc:
    '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M9 13h6"/><path d="M9 17h4"/>',
  study:
    '<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2V5z"/><path d="M4 19a2 2 0 0 1 2-2h13"/>',
  photo:
    '<path d="M4 8h3l1.6-2h6.8L17 8h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13" r="3.2"/>',
  other:
    '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"/>'
}
const EMOJI = { errand: '🛵', doc: '📄', study: '📚', photo: '📷', other: '✨' }

export default {
  name: 'CatIcon',
  props: {
    cat: { type: String, default: 'other' },
    size: { type: [Number, String], default: 32 }
  },
  computed: {
    svg() {
      const d = PATHS[this.cat] || PATHS.other
      return (
        '<svg viewBox="0 0 24 24" width="100%" height="100%" fill="none" stroke="currentColor" ' +
        'stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + d + '</svg>'
      )
    },
    emoji() {
      return EMOJI[this.cat] || EMOJI.other
    }
  }
}
</script>

<style scoped>
.cat-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  line-height: 0;
}
.cat-icon-emoji {
  line-height: 1;
}
</style>
