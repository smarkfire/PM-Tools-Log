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
        <div v-show="isEmpty" class="empty-tip">该时间段内暂无 AI 调用记录</div>
        <div v-show="!isEmpty" ref="chartRef" class="chart"></div>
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
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import { Refresh } from '@element-plus/icons-vue';
import * as echarts from 'echarts/core';
import { BarChart, LineChart } from 'echarts/charts';
import { GridComponent, LegendComponent, TooltipComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import { aiUsageApi, AiUsageOverview } from '../../api';

echarts.use([GridComponent, TooltipComponent, LegendComponent, LineChart, BarChart, CanvasRenderer]);

const days = ref(30);
const loading = ref(false);
const data = ref<AiUsageOverview | null>(null);
const chartRef = ref<HTMLElement>();
let chart: echarts.ECharts | null = null;

const isEmpty = computed(() => {
  const list = data.value?.daily;
  return !list || list.every((d) => d.calls === 0 && d.totalTokens === 0);
});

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

// ---- ECharts 每日消耗曲线 ----
function renderChart() {
  const d = data.value;
  if (!d || isEmpty.value) return;
  if (!chart) {
    chart = echarts.init(chartRef.value!);
  }
  chart.setOption({
    tooltip: {
      trigger: 'axis',
      formatter(params: any) {
        const i = params[0].dataIndex as number;
        const day = d.daily[i];
        return (
          `${day.day}<br/>` +
          `Token 消耗：<b>${fmt(day.totalTokens)}</b><br/>` +
          `调用次数：<b>${day.calls}</b><br/>` +
          `平均耗时：<b>${fmtDuration(day.avgDurationMs)}</b>`
        );
      },
    },
    legend: { data: ['Token 消耗', '调用次数'], top: 0 },
    grid: { left: 10, right: 10, top: 36, bottom: 4, containLabel: true },
    xAxis: {
      type: 'category',
      data: d.daily.map((x) => x.day.slice(5)),
      boundaryGap: true,
    },
    yAxis: [
      { type: 'value', name: 'Token', splitLine: { lineStyle: { type: 'dashed' } } },
      { type: 'value', name: '次数', splitLine: { show: false } },
    ],
    series: [
      {
        name: 'Token 消耗',
        type: 'line',
        smooth: true,
        data: d.daily.map((x) => x.totalTokens),
        areaStyle: { opacity: 0.1 },
        symbolSize: 6,
      },
      {
        name: '调用次数',
        type: 'bar',
        yAxisIndex: 1,
        data: d.daily.map((x) => x.calls),
        barMaxWidth: 20,
        itemStyle: { opacity: 0.55, borderRadius: [3, 3, 0, 0] },
      },
    ],
  });
}

function handleResize() {
  chart?.resize();
}

async function load() {
  loading.value = true;
  try {
    const res = await aiUsageApi.overview(days.value);
    data.value = res.data;
    await nextTick();
    renderChart();
  } finally {
    loading.value = false;
  }
}

onMounted(() => {
  load();
  window.addEventListener('resize', handleResize);
});

onBeforeUnmount(() => {
  window.removeEventListener('resize', handleResize);
  chart?.dispose();
  chart = null;
});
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
  height: 280px;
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
