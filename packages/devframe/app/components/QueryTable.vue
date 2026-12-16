<script setup lang="ts">
import type { QueryRow } from '../../src/shared/protocol'
import { isBrandQuery } from '../../src/shared/brand'
import { formatMetric } from '../format'

const { queries, brandTerms = [] } = defineProps<{ queries: QueryRow[], brandTerms?: string[] }>()
</script>

<template>
  <div class="frame">
    <table class="queries">
      <thead>
        <tr>
          <th scope="col" class="query">
            Query
          </th>
          <th scope="col">
            Clicks
          </th>
          <th scope="col">
            <span class="full">Impressions</span><span class="short" aria-hidden="true">Impr.</span>
          </th>
          <th scope="col">
            CTR
          </th>
          <th scope="col">
            <span class="full">Position</span><span class="short" aria-hidden="true">Pos.</span>
          </th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in queries" :key="row.query">
          <th scope="row" class="query" :title="row.query">
            <span v-if="brandTerms.length && isBrandQuery(row.query, brandTerms)" class="tag">Brand</span>{{ row.query }}
          </th>
          <td class="tabular">
            {{ formatMetric(row.clicks, 'clicks') }}
          </td>
          <td class="tabular">
            {{ formatMetric(row.impressions, 'impressions') }}
          </td>
          <td class="tabular">
            {{ formatMetric(row.ctr, 'ctr') }}
          </td>
          <td class="tabular">
            {{ formatMetric(row.position, 'position') }}
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<style scoped>
/* A side panel is narrow. Below this width the long headers collide, so the
   table shows short ones and keeps the full words for screen readers. */
.frame {
  container-type: inline-size;
}

.short {
  display: none;
}

@container (max-width: 520px) {
  .full {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
  }

  .short {
    display: inline;
  }

  th.query {
    width: 40%;
  }
}

.queries {
  width: 100%;
  border-collapse: collapse;
  table-layout: fixed;
  font-size: 13px;
}

th,
td {
  padding: 6px 8px;
  border-bottom: 1px solid var(--grid);
  text-align: right;
  white-space: nowrap;
}

thead th {
  color: var(--muted);
  font-size: 12px;
  font-weight: 500;
}

th.query {
  width: 46%;
  overflow: hidden;
  text-align: left;
  text-overflow: ellipsis;
  font-weight: 400;
}

thead th.query {
  font-weight: 500;
}

.tag {
  margin-right: 6px;
  padding: 0 5px;
  border-radius: 4px;
  background: color-mix(in srgb, var(--primary) 14%, var(--surface));
  color: var(--primary);
  font-size: 11px;
  font-weight: 600;
}

tbody tr:last-child th,
tbody tr:last-child td {
  border-bottom: 0;
}
</style>
