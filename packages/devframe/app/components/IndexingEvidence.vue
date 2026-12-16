<script setup lang="ts">
import type { PageIndexing } from '../../src/shared/protocol'
import { computed } from 'vue'
import { formatDay } from '../format'

const { indexing } = defineProps<{ indexing: PageIndexing }>()

/** Google's verdict in words. Google's own coverage state follows it. */
const VERDICTS: Record<string, { label: string, tone: 'good' | 'warn' | 'bad' }> = {
  PASS: { label: 'On Google', tone: 'good' },
  PARTIAL: { label: 'On Google, with issues', tone: 'warn' },
  NEUTRAL: { label: 'Not on Google', tone: 'bad' },
  FAIL: { label: 'Not on Google: error', tone: 'bad' },
}

const saved = computed(() => indexing._tag === 'Saved' ? indexing : null)
const verdict = computed(() => saved.value?.verdict ? VERDICTS[saved.value.verdict] ?? null : null)
/** Google chose a canonical other than the page's own. */
const otherCanonical = computed(() => {
  const row = saved.value
  return row?.googleCanonical && row.userCanonical && row.googleCanonical !== row.userCanonical ? row.googleCanonical : null
})

function day(value: string | null): string | null {
  return value ? formatDay(value.slice(0, 10), true) : null
}
</script>

<template>
  <div v-if="saved" class="evidence">
    <p class="status">
      <span v-if="verdict" class="verdict" :class="verdict.tone">{{ verdict.label }}</span>
      <span v-if="saved.coverageState" class="muted">{{ saved.coverageState }}</span>
    </p>
    <dl class="facts">
      <template v-if="saved.lastCrawlTime">
        <dt>Last crawled</dt>
        <dd>{{ day(saved.lastCrawlTime) }}</dd>
      </template>
      <dt>Inspected</dt>
      <dd>{{ day(saved.lastCheckedAt) }}</dd>
    </dl>
    <p v-if="otherCanonical" class="warning">
      Google chose another canonical: <code class="mono">{{ otherCanonical }}</code>
    </p>
    <a v-if="saved.inspectionResultLink" :href="saved.inspectionResultLink" target="_blank" rel="noopener">Open in Search Console</a>
  </div>
  <p v-else-if="indexing._tag === 'NotSaved'" class="muted">
    gscdump has no saved URL Inspection for this URL yet.
  </p>
  <p v-else-if="indexing._tag === 'RateLimited'" class="muted">
    gscdump limits reads per minute. Try again in a minute.
  </p>
  <p v-else-if="indexing._tag === 'Failed'" class="muted">
    Indexing Evidence did not load: {{ indexing.message }}
  </p>
</template>

<style scoped>
.evidence {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.status {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 10px;
  margin: 0;
}

.verdict {
  font-weight: 600;
}

.good {
  color: var(--good);
}

.warn {
  color: var(--primary);
}

.bad {
  color: var(--bad);
}

.facts {
  display: grid;
  grid-template-columns: max-content 1fr;
  gap: 2px 12px;
  margin: 0;
  font-size: 13px;
}

.facts dt {
  color: var(--muted);
}

.facts dd {
  margin: 0;
}

.warning {
  margin: 0;
  font-size: 13px;
  overflow-wrap: anywhere;
}

p {
  margin: 0;
}
</style>
