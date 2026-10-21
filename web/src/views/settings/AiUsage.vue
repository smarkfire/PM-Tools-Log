<template>
  <div class="page-container">
    <div class="page-header">
      <div class="page-title">AI 用量统计</div>
      <div class="page-desc">大模型调用的 Token 消耗与响应耗时（仅项目总监/系统管理员可见）</div>
    </div>

    <el-card shadow="never" class="filter-card">
      <div class="filter-bar">
        <el-radio-group v-model="days" @change="load">
          <el-radio-button :value="7">近 7 天</el-radio-button>
          <el-radio-button :value="30">近 30 天</el-radio-button>
          <el-radio-button :value="90">近 90 天</el-radio-button>
        </el-radio-group>
        <el-button :icon="Refresh" circle @click="load" />
      </div>
    </el-card>

    <div v-loading="loading">
      <!-- 总量卡片 -->
      <div class="stat-cards">
        <el-card shadow="never" class="stat-card">
          <div class="stat-label">总调用次数</div>
          <div class="stat-value">{{ fmt(data?.totals.calls) }}</div>
          <div class="stat-sub">成功率 {{ data?.totals.successRate ?? 100 }}%</div>
        </el-card>
        <el-card shadow="never" class="stat-card">
          <div class="stat-label">总 Token 消耗</div>
          <div class="stat-value">{{ fmt(data?.totals.totalTokens) }}</div>
          <div class="stat-sub">
            输入 {{ fmt(data?.totals.promptTokens) }} / 输出 {{ fmt(data?.totals.completionTokens) }}
          </div>
        </el-card>
        <el-card shadow="never" class="stat-card">
          <div class="stat-label">平均响应耗时</div>
          <div class="stat-value">{{ fmtDuration(data?.totals.avgDurationMs) }}</div>
          <div class="stat-sub">每次请求（后端实测）</div>
        </el-card>
        <el-card shadow="never" class="stat-card">
          <div class="stat-label">日均消耗</div>
          <div class="stat-value">{{ fmt(avgDailyTokens) }}</div>
          <div class="stat-sub">Token / 天（近 {{ days }} 天）</div>
        </el-card>
      </div>

      <!-- 每日消耗曲线 -->
      <el-card shadow="never" class="chart-card">
        <div class="card-title">每日 Token 消耗</div>
        <div v-if="maxDailyTokens === 0" class="empty-tip">该时间段内暂无 AI 调用记录</div>
        <svg v-else :viewBox="`0 0 ${chartW} ${chartH}`" class="chart" preserveAspectRatio="none">
          <!-- 网格线 -->
          <line
            v-for="i in 4"
            :key="'g' + i"
            :x1="padL"
            :x2="chartW - padR"
            :y1="padT + ((chartH - padT - padB) / 4) * i"
            :y2="padT + ((chartH - padT - padB) / 4) * i"
            class="grid-line"
          />
          <polyline :points="linePoints" class="chart-line" />
          <polygon :points="areaPoints" class="chart-area" />
          <g v-for="(p, i) in pointCoords" :key="i">
            <circle :cx="p.x" :cy="p.y" r="3" class="chart-dot">
              <title>{{ data!.daily[i].day }}：{{ fmt(data!.daily[i].totalTokens) }} tokens，{{ data!.daily[i].calls }} 次调用</title>
            </circle>
          </g>
          <!-- X 轴日期（稀疏显示） -->
          <text
            v-for="(p, i) in pointCoords"
            :key="'t' + i"
            v-show="i % labelEvery === 0"
            :x="p.x"
            :y="chartH - 6"
            class="axis-text"
            text-anchor="middle"
          >
            {{ data!.daily[i].day.slice(5) }}
          </text>
          <!-- Y 轴最大值 -->
          <text :x="padL" :y="padT - 4" class="axis-text">{{ fmt(maxDailyTokens) }}</text>
        </svg>
      </el-card>

      <div class="two-col">
        <!-- 按功能分布 -->
        <el-card shadow="never">
          <div class="card-title">按功能分布</div>
          <el-table :data="data?.byFeature || []" stripe size="small">
            <el-table-column label="功能" min-width="120">
              <template #default="{ row }">{{ featureLabel(row.feature) }}</template>
            </el-table-column>
            <el-table-column prop="calls" label="调用次数" width="90" align="right" />
            <el-table-column label="Token 消耗" width="110" align="right">
              <template #default="{ row }">{{ fmt(row.totalTokens) }}</template>
            </el-table-column>
            <el-table-column label="平均耗时" width="100" align="right">
              <template #default="{ row }">{{ fmtDuration(row.avgDurationMs) }}</template>
            </el-table-column>
          </el-table>
        </el-card>

        <!-- 按人员分布 -->
        <el-card shadow="never">
          <div class="card-title">按人员分布（Top 20）</div>
          <el-table :data="data?.byUser || []" stripe size="small" max-height="360">
            <el-table-column prop="displayName" label="姓名" width="100" />
            <el-table-column prop="username" label="工号" width="100" />
            <el-table-column prop="calls" label="调用次数" width="90" align="right" />
            <el-table-column label="Token 消耗" width="110" align="right">
              <template #default="{ row }">{{ fmt(row.totalTokens) }}</template>
            </el-table-column>
            <el-table-column label="平均耗时" min-width="90" align="right">
              <template #default="{ row }">{{ fmtDuration(row.avgDurationMs) }}</template>
            </el-table-column>
          </el-table>
        </el-card>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { Refresh } from '@element-plus/icons-vue';
import { aiUsageApi, AiUsageOverview } from '../../api';

const days = ref(30);
const loading = ref(false);
const data = ref<AiUsageOverview | null>(null);

// ---- 数字格式化 ----
function fmt(n?: number | null): string {
  if (n === null || n === undefined) return '-';
  if (n >= 100_000_000) return (n / 100_000_000).toFixed(1) + ' 亿';
  if (n >= 10_000) return (n / 10_000).toFixed(1) + ' 万';
  return n.toLocaleString();
}

function fmtDuration(ms?: number | null): string {
  if (!ms) return '-';
  return ms >= 1000 ? (ms / 1000).toFixed(1) + ' s' : ms + ' ms';
}

function featureLabel(f: string): string {
  const map: Record<string, string> = {
    log_optimize: '日志优化',
    report: '报告生成',
    chat: 'AI 助手',
  };
  return map[f] || f;
}

const avgDailyTokens = computed(() => {
  if (!data.value || data.value.daily.length === 0) return 0;
  return Math.round(data.value.totals.totalTokens / data.value.daily.length);
});

// ---- SVG 折线图 ----
const chartW = 800;
const chartH = 240;
const padL = 16;
const padR = 16;
const padT = 24;
const padB = 28;

const maxDailyTokens = computed(() =>
  Math.max(0, ...(data.value?.daily.map((d) => d.totalTokens) || [0]))
);

const labelEvery = computed(() => {
  const n = data.value?.daily.length || 1;
  return Math.max(1, Math.ceil(n / 10));
});

const pointCoords = computed(() => {
  const list = data.value?.daily || [];
  if (list.length === 0 || maxDailyTokens.value === 0) return [];
  const innerW = chartW - padL - padR;
  const innerH = chartH - padT - padB;
  return list.map((d, i) => ({
    x: padL + (list.length === 1 ? innerW / 2 : (innerW / (list.length - 1)) * i),
    y: padT + innerH - (d.totalTokens / maxDailyTokens.value) * innerH,
  }));
});

const linePoints = computed(() => pointCoords.value.map((p) => `${p.x},${p.y}`).join(' '));
const areaPoints = computed(() => {
  const pts = pointCoords.value;
  if (pts.length === 0) return '';
  return `${padL},${chartH - padB} ` + linePoints.value + ` ${chartW - padR},${chartH - padB}`;
});

async function load() {
  loading.value = true;
  try {
    const res = await aiUsageApi.overview(days.value);
    data.value = res.data;
  } finally {
    loading.value = false;
  }
}

onMounted(load);
</script>

<style scoped>
.stat-cards {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 12px;
  margin-bottom: 12px;
}
.stat-card :deep(.el-card__body) {
  padding: 16px;
}
.stat-label {
  font-size: 13px;
  color: var(--el-text-color-secondary);
}
.stat-value {
  font-size: 26px;
  font-weight: 600;
  margin: 6px 0 4px;
}
.stat-sub {
  font-size: 12px;
  color: var(--el-text-color-secondary);
}
.chart-card {
  margin-bottom: 12px;
}
.card-title {
  font-size: 15px;
  font-weight: 600;
  margin-bottom: 12px;
}
.chart {
  width: 100%;
  height: 240px;
}
.grid-line {
  stroke: var(--el-border-color-lighter);
  stroke-width: 1;
}
.chart-line {
  fill: none;
  stroke: var(--el-color-primary);
  stroke-width: 2;
}
.chart-area {
  fill: var(--el-color-primary);
  opacity: 0.08;
}
.chart-dot {
  fill: var(--el-color-primary);
}
.axis-text {
  font-size: 11px;
  fill: var(--el-text-color-secondary);
}
.empty-tip {
  color: var(--el-text-color-secondary);
  text-align: center;
  padding: 60px 0;
}
.two-col {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}
@media (max-width: 900px) {
  .two-col {
    grid-template-columns: 1fr;
  }
}
</style>
