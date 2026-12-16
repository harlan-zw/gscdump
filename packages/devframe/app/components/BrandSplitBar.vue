<script setup lang="ts">
import type { BrandSplit } from '../../src/shared/protocol'
import { computed } from 'vue'
import { formatMetric } from '../format'

const { split } = defineProps<{ split: BrandSplit }>()

const clicks = computed(() => split.brand.clicks + split.nonBrand.clicks)
/** The Brand share of query clicks. Impressions decide when the page has no clicks. */
const share = computed(() => {
  if (clicks.value > 0)
    return split.brand.clicks / clicks.value
  const impressions = split.brand.impressions + split.nonBrand.impressions
  return impressions > 0 ? split.brand.impressions / impressions : 0
})
const basis = computed(() => clicks.value > 0 ? 'clicks' : 'impressions')
const percent = computed(() => `${Math.round(share.value * 100)}%`)
</script>

<template>
  <div class="split">
    <div class="bar" role="img" :aria-label="`Brand queries earn ${percent} of query ${basis}`">
      <span class="brand-part" :style="{ width: `${share * 100}%` }" />
    </div>
    <p class="legend">
      <span><strong>Brand {{ percent }}</strong> of query {{ basis }}</span>
      <span class="muted">
        {{ formatMetric(split.brand.clicks, 'clicks') }} Brand clicks ·
        {{ formatMetric(split.nonBrand.clicks, 'clicks') }} non-brand clicks
      </span>
    </p>
    <p v-if="!split.complete" class="muted note">
      From the page's top 250 queries.
    </p>
  </div>
</template>

<style scoped>
.split {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-bottom: 10px;
}

.bar {
  height: 6px;
  overflow: hidden;
  border-radius: 3px;
  background: color-mix(in srgb, var(--link) 25%, var(--surface));
}

.brand-part {
  display: block;
  height: 100%;
  background: var(--primary);
}

.legend {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 2px 12px;
  margin: 0;
  font-size: 13px;
}

.note {
  margin: 0;
  font-size: 12px;
}
</style>
