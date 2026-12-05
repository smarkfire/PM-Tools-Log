<template>
  <div class="page-container dashboard">
    <!-- 欢迎横幅：问候 + 本周进度环 -->
    <section class="hero">
      <div class="hero-copy">
        <div class="hero-eyebrow">
          <span class="hero-dot"></span>
          {{ todayLabel }} · {{ userStore.roleLabel }}
        </div>
        <h1 class="hero-title">{{ greeting }}，{{ displayName }}</h1>
        <p class="hero-sub">
          今天也要认真记录工作。AI 已就位，帮你把日志写清楚、把报告理明白。
        </p>
        <div class="hero-actions">
          <el-button
            v-if="menus.logsWrite !== false"
            class="hero-btn"
            type="primary"
            size="large"
            @click="go('/logs/write')"
          >
            <el-icon><EditPen /></el-icon>
            <span>写今日日志</span>
          </el-button>
          <el-button
            v-if="menus.logsWriteV2 !== false"
            class="hero-btn-ghost"
            size="large"
            @click="go('/logs/write-v2')"
          >
            <el-icon><MagicStick /></el-icon>
            <span>让 Agent 帮我写</span>
          </el-button>
        </div>
      </div>

      <div class="hero-week">
        <div class="week-ring" :style="weekRingStyle">
          <div class="week-ring-inner">
            <span class="ring-value">
              {{ stats.weekProgress.filled }}<small>/{{ stats.weekProgress.total }}</small>
            </span>
            <span class="ring-label">本周填写</span>
          </div>
        </div>
        <div class="week-copy">
          <div class="week-copy-title">本周填写进度</div>
          <div class="week-copy-main">
            <template v-if="weekPercent >= 100">本周已填满</template>
            <template v-else-if="stats.weekProgress.total > 0">
              还差 <strong>{{ stats.weekProgress.total - stats.weekProgress.filled }}</strong> 天
            </template>
            <template v-else>暂无填写要求</template>
          </div>
          <div class="week-copy-tip">
            {{ weekPercent >= 100 ? '保持记录节奏，报告会更省心' : '连续记录，AI 生成的报告更准确' }}
          </div>
        </div>
      </div>
    </section>

    <!-- 智能体集中展示 -->
    <section class="ai-section">
      <div class="section-head">
        <div>
          <div class="section-eyebrow">
            <el-icon><MagicStick /></el-icon>
            AI WORKBENCH
          </div>
          <h2 class="section-title">智能体</h2>
          <p class="section-desc">把日常事务交给 AI：写日志、做计划、出报告、查资料。</p>
        </div>
        <span class="section-count">{{ aiAgents.length }} 项可用</span>
      </div>

      <aside class="usage-card">
        <div class="usage-head">
          <div class="usage-eyebrow">PERSONAL AI USAGE</div>
          <div class="usage-title-row">
            <span class="usage-title">我的 AI 用量</span>
            <span class="usage-period">近 30 天</span>
          </div>
        </div>

        <div class="usage-metrics">
          <div class="usage-metric">
            <span class="usage-value">{{ fmtAiNum(aiUsage?.totals.calls) }}</span>
            <span class="usage-label">调用次数</span>
          </div>
          <div class="usage-metric">
            <span class="usage-value">{{ fmtAiNum(aiUsage?.totals.totalTokens) }}</span>
            <span class="usage-label">Token 消耗</span>
          </div>
          <div class="usage-metric">
            <span class="usage-value">{{ fmtAiDuration(aiUsage?.totals.avgDurationMs) }}</span>
            <span class="usage-label">平均耗时</span>
          </div>
          <div class="usage-metric">
            <span class="usage-value">{{ aiUsage ? aiUsage.totals.successRate + '%' : '-' }}</span>
            <span class="usage-label">成功率</span>
          </div>
        </div>

        <div class="usage-foot">
          <span>仅统计本人调用</span>
          <button
            v-if="userStore.isDirector"
            type="button"
            class="usage-link"
            @click="go('/admin/ai-usage')"
          >
            全站用量 →
          </button>
          <button v-else type="button" class="usage-link" @click="go('/profile')">
            配置 AI Key →
          </button>
        </div>
      </aside>

      <div class="agent-grid">
        <button
          v-for="agent in aiAgents"
          :key="agent.key"
          type="button"
          class="agent-card"
          :class="'accent-' + agent.accent"
          @click="go(agent.route)"
        >
          <div class="agent-top">
            <span class="agent-icon">
              <el-icon :size="21"><component :is="agent.icon" /></el-icon>
            </span>
            <span v-if="agent.hot" class="agent-badge">推荐</span>
            <el-icon class="agent-arrow"><ArrowRight /></el-icon>
          </div>
          <div class="agent-name">{{ agent.name }}</div>
          <div class="agent-desc">{{ agent.desc }}</div>
          <div class="agent-foot">
            <span class="agent-tag">{{ agent.category }}</span>
            <span
              v-if="agentStatus(agent.feature)"
              class="agent-usage"
              title="全站近 30 天调用次数"
            >
              <i></i>
              {{ agentStatus(agent.feature) }}
            </span>
          </div>
        </button>
      </div>
    </section>

    <!-- 关键数据 -->
    <section class="stat-grid">
      <div
        v-for="c in cards"
        :key="c.label"
        class="stat-card"
        :class="'stat-card--' + c.color"
      >
        <div class="stat-icon">
          <el-icon :size="21"><component :is="c.icon" /></el-icon>
        </div>
        <div class="stat-info">
          <div class="stat-value">{{ c.display }}</div>
          <div class="stat-label">{{ c.label }}</div>
        </div>
      </div>
    </section>

    <!-- 趋势与分布 -->
    <section class="charts-grid">
      <div class="chart-card">
        <div class="card-head">
          <div>
            <div class="card-title">近 7 日填写趋势</div>
            <div class="card-sub">{{ stats.scopeType === 'team' ? '团队' : '我的' }} · 按天统计</div>
          </div>
          <span class="card-chip">近 7 天</span>
        </div>
        <div class="trend-chart">
          <div
            v-for="d in trend7dFull"
            :key="d.date"
            class="trend-col"
            :class="{ 'is-today': d.isToday }"
          >
            <span class="trend-val">{{ d.cnt }}</span>
            <div class="trend-bar-track">
              <div class="trend-bar" :style="{ height: d.height + 'px' }"></div>
            </div>
            <span class="trend-date" :class="{ 'trend-today': d.isToday }">{{ d.label }}</span>
          </div>
        </div>
      </div>

      <div v-if="stats.byProject?.length" class="chart-card dist-card">
        <div class="card-head">
          <div>
            <div class="card-title">各项目日志数量</div>
            <div class="card-sub">最近统计</div>
          </div>
          <span class="card-chip">{{ stats.byProject.length }} 个项目</span>
        </div>
        <div class="project-bars">
          <div v-for="item in stats.byProject" :key="item.id" class="project-bar-item">
            <span class="bar-label" :title="item.name">{{ item.name }}</span>
            <div class="bar-track">
              <div class="bar-fill" :style="{ width: barWidth(item.cnt) + '%' }"></div>
            </div>
            <span class="bar-value">{{ item.cnt }}</span>
          </div>
        </div>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, type Component } from 'vue';
import { useRouter } from 'vue-router';
import {
  Document,
  Calendar,
  User,
  Folder,
  EditPen,
  DataAnalysis,
  ChatDotRound,
  ArrowRight,
  MagicStick,
} from '@element-plus/icons-vue';
import {
  logApi,
  projectApi,
  aiUsageApi,
  type AiUsageOverview,
  type AiUsagePersonal,
} from '../api';
import { useUserStore } from '../stores/user';
import { useConfigStore } from '../stores/config';
import type { LogStats, Project } from '../types';

const router = useRouter();
const userStore = useUserStore();
const configStore = useConfigStore();

const stats = ref<LogStats>({
  scopeType: 'self',
  total: 0,
  today: 0,
  activeUsers: 0,
  avgScore: null,
  todayScore: null,
  todayUsers: 0,
  weekProgress: { filled: 0, total: 5 },
  trend7d: [],
  byProject: [],
});
const projects = ref<Project[]>([]);

// 我的 AI 用量
const aiUsage = ref<AiUsagePersonal | null>(null);
// 全站各功能用量（仅项目总监/管理员可获取，用于智能体卡片状态）
const aiOverview = ref<AiUsageOverview | null>(null);

const menus = computed(() => configStore.menuVisibility);
const displayName = computed(() => userStore.user?.displayName || userStore.user?.username || '同学');

const todayLabel = computed(() => {
  const d = new Date();
  const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日 · ${weekdays[d.getDay()]}`;
});

function go(path: string) {
  router.push(path);
}

function fmtAiNum(n?: number | null): string {
  if (n === null || n === undefined) return '-';
  if (n >= 100_000_000) return (n / 100_000_000).toFixed(1) + ' 亿';
  if (n >= 10_000) return (n / 10_000).toFixed(1) + ' 万';
  return n.toLocaleString();
}

function fmtAiDuration(ms?: number | null): string {
  if (!ms) return '-';
  return ms >= 1000 ? (ms / 1000).toFixed(1) + ' s' : ms + ' ms';
}

const greeting = computed(() => {
  const h = new Date().getHours();
  if (h < 6) return '凌晨好';
  if (h < 12) return '早上好';
  if (h < 14) return '中午好';
  if (h < 18) return '下午好';
  return '晚上好';
});

// 统计卡：按数据权限视图切换团队/个人口径
const cards = computed(() => {
  if (stats.value.scopeType === 'team') {
    return [
      { label: '团队日志', display: String(stats.value.total), icon: Document, color: 'blue' },
      { label: '今日已填', display: stats.value.todayUsers + ' 人', icon: Calendar, color: 'green' },
      { label: '活跃成员', display: stats.value.activeUsers + ' 人', icon: User, color: 'orange' },
      { label: '管辖项目', display: String(projects.value.length), icon: Folder, color: 'purple' },
    ];
  }
  return [
    { label: '我的日志', display: String(stats.value.total), icon: Document, color: 'blue' },
    { label: '今日得分', display: stats.value.todayScore != null ? stats.value.todayScore + ' 分' : '未填', icon: Calendar, color: 'green' },
    { label: '我的平均分', display: stats.value.avgScore != null ? stats.value.avgScore + ' 分' : '未评', icon: User, color: 'orange' },
    { label: '参与项目', display: String(projects.value.length), icon: Folder, color: 'purple' },
  ];
});

// 本周填写进度百分比（上限 100）
const weekPercent = computed(() => {
  const { filled, total } = stats.value.weekProgress;
  if (total <= 0) return 0;
  return Math.min(100, Math.round((filled / total) * 100));
});

const weekRingStyle = computed(() => ({
  background: `conic-gradient(#6ea8ff ${weekPercent.value}%, rgba(255, 255, 255, 0.14) 0)`,
}));

// 近 7 日趋势：补全缺失日期为 0，按最大值归一化柱高
function localDateStr(d: Date) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

const trend7dFull = computed(() => {
  const map = new Map<string, number>();
  for (const t of stats.value.trend7d) map.set((t.date || '').slice(0, 10), t.cnt);
  const days: { date: string; label: string; isToday: boolean; cnt: number; height: number }[] = [];
  const today = new Date();
  for (let i = 6; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(today.getDate() - i);
    const key = localDateStr(d);
    days.push({
      date: key,
      label: i === 0 ? '今天' : `${d.getMonth() + 1}/${d.getDate()}`,
      isToday: i === 0,
      cnt: map.get(key) || 0,
      height: 0,
    });
  }
  const max = Math.max(...days.map((x) => x.cnt), 1);
  days.forEach((x) => (x.height = Math.round((x.cnt / max) * 92)));
  return days;
});

function barWidth(cnt: number) {
  const max = Math.max(...stats.value.byProject.map((p) => p.cnt), 1);
  return Math.max(8, (cnt / max) * 100);
}

// ==================== 智能体 ====================
interface AgentItem {
  key: string;
  name: string;
  desc: string;
  category: string;
  route: string;
  icon: Component;
  accent: string;
  feature?: string;
  hot?: boolean;
}

const aiAgents = computed<AgentItem[]>(() => {
  const m = menus.value;
  const list: AgentItem[] = [
    {
      key: 'plan',
      name: 'AI 项目计划',
      desc: '一句需求生成计划草稿，AI 质检帮你查漏补缺。',
      category: '计划',
      route: '/plans',
      icon: Calendar,
      accent: 'violet',
    },
    {
      key: 'log-agent',
      name: 'AI 日志填写',
      desc: '对话式梳理今日工作，自动生成并质检规范日志。',
      category: '日志',
      route: '/logs/write-v2',
      icon: MagicStick,
      accent: 'indigo',
      feature: 'log_optimize',
      hot: true,
    },
    {
      key: 'report',
      name: 'AI 报告生成',
      desc: '基于工作日志，一键生成个人 / 项目周报月报。',
      category: '报告',
      route: '/reports',
      icon: DataAnalysis,
      accent: 'emerald',
      feature: 'report',
    },
    {
      key: 'chat',
      name: 'AI 助手',
      desc: '按你的日志数据权限，随时问答与检索。',
      category: '问答',
      route: '/chat',
      icon: ChatDotRound,
      accent: 'amber',
      feature: 'chat',
    },
  ];

  return list.filter((a) => {
    switch (a.key) {
      case 'log-agent':
        return m.logsWriteV2 !== false;
      case 'plan':
        return m.plans !== false;
      case 'report':
        return m.reports !== false;
      case 'chat':
        return m.chat !== false;
      default:
        return true;
    }
  });
});

const featureCalls = computed<Record<string, number>>(() => {
  const map: Record<string, number> = {};
  for (const f of aiOverview.value?.byFeature || []) map[f.feature] = f.calls;
  return map;
});

function agentStatus(feature?: string): string {
  if (!feature) return '';
  const calls = featureCalls.value[feature];
  if (!calls) return '';
  return `近 30 天 ${fmtAiNum(calls)} 次`;
}

// ==================== 数据加载 ====================
async function loadAiUsage() {
  try {
    const res = await aiUsageApi.my(30);
    aiUsage.value = res.data;
  } catch {
    // 用量接口异常不影响工作台其他内容
  }
}

async function loadAiOverview() {
  try {
    const res = await aiUsageApi.overview(30);
    aiOverview.value = res.data;
  } catch {
    // 非管理员或接口异常时静默降级
  }
}

onMounted(async () => {
  if (userStore.isLoggedIn && !configStore.loaded) {
    configStore.fetchMenus();
  }
  loadAiUsage();
  if (userStore.isDirector) loadAiOverview();

  try {
    const [statsRes, projectRes] = await Promise.all([logApi.stats(), projectApi.list()]);
    stats.value = statsRes.data;
    projects.value = projectRes.data || [];
  } catch {
    // 错误已在拦截器统一提示
  }
});
</script>

<style scoped>
.dashboard {
  --ink-900: #101828;
  --ink-700: #344054;
  --ink-500: #667085;
  --line: #e9edf3;
  --card-shadow: 0 1px 2px rgba(16, 24, 40, 0.04), 0 10px 28px -18px rgba(16, 24, 40, 0.18);
  max-width: 1280px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 18px;
}

/* ==================== 欢迎横幅 ==================== */
.hero {
  position: relative;
  isolation: isolate;
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 24px;
  padding: 26px 28px;
  border-radius: 20px;
  color: #fff;
  background: linear-gradient(118deg, #141e2c 0%, #1b293c 46%, #254063 100%);
  box-shadow: 0 20px 44px -26px rgba(20, 30, 44, 0.75);
}

.hero::before {
  content: '';
  position: absolute;
  inset: 0;
  z-index: -1;
  background-image:
    linear-gradient(rgba(255, 255, 255, 0.045) 1px, transparent 1px),
    linear-gradient(90deg, rgba(255, 255, 255, 0.045) 1px, transparent 1px);
  background-size: 38px 38px;
  -webkit-mask-image: linear-gradient(115deg, rgba(0, 0, 0, 0.9), transparent 72%);
  mask-image: linear-gradient(115deg, rgba(0, 0, 0, 0.9), transparent 72%);
}

.hero::after {
  content: '';
  position: absolute;
  z-index: -1;
  width: 380px;
  height: 380px;
  right: -90px;
  top: -170px;
  background: radial-gradient(circle, rgba(88, 146, 255, 0.55), transparent 64%);
}

.hero-copy {
  position: relative;
  z-index: 1;
  min-width: 0;
}

.hero-eyebrow {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 4px 11px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  background: rgba(255, 255, 255, 0.07);
  font-size: 12px;
  letter-spacing: 0.3px;
  color: rgba(255, 255, 255, 0.68);
}

.hero-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #5eead4;
  box-shadow: 0 0 0 3px rgba(94, 234, 212, 0.18);
}

.hero-title {
  margin-top: 14px;
  font-size: 26px;
  font-weight: 700;
  line-height: 1.25;
  letter-spacing: 0.2px;
}

.hero-sub {
  max-width: 540px;
  margin-top: 8px;
  font-size: 13.5px;
  line-height: 1.7;
  color: rgba(255, 255, 255, 0.66);
}

.hero-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin-top: 20px;
}

.hero-btn {
  border: none;
  font-weight: 600;
  border-radius: 10px;
  background: linear-gradient(135deg, #4f8cff, #2f6bff);
  box-shadow: 0 10px 22px -10px rgba(64, 140, 255, 0.85);
}

.hero-btn:hover,
.hero-btn:focus {
  background: linear-gradient(135deg, #5f98ff, #3f79ff);
}

.hero-btn-ghost {
  color: #dbe7ff;
  border-color: rgba(255, 255, 255, 0.18);
  background: rgba(255, 255, 255, 0.06);
  border-radius: 10px;
}

.hero-btn-ghost:hover,
.hero-btn-ghost:focus {
  color: #fff;
  border-color: rgba(255, 255, 255, 0.3);
  background: rgba(255, 255, 255, 0.12);
}

.hero-week {
  position: relative;
  z-index: 1;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 14px 18px;
  border-radius: 16px;
  border: 1px solid rgba(255, 255, 255, 0.1);
  background: rgba(255, 255, 255, 0.06);
  backdrop-filter: blur(6px);
}

.week-ring {
  width: 92px;
  height: 92px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  flex-shrink: 0;
}

.week-ring-inner {
  width: 72px;
  height: 72px;
  border-radius: 50%;
  background: #182334;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.06);
}

.ring-value {
  font-size: 20px;
  font-weight: 700;
  line-height: 1;
}

.ring-value small {
  font-size: 11px;
  font-weight: 500;
  color: rgba(255, 255, 255, 0.55);
}

.ring-label {
  margin-top: 5px;
  font-size: 10px;
  letter-spacing: 0.5px;
  color: rgba(255, 255, 255, 0.55);
}

.week-copy {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.week-copy-title {
  font-size: 12px;
  color: rgba(255, 255, 255, 0.6);
}

.week-copy-main {
  font-size: 14px;
  font-weight: 600;
}

.week-copy-main strong {
  color: #ffd28a;
  font-size: 16px;
}

.week-copy-tip {
  max-width: 150px;
  font-size: 11.5px;
  line-height: 1.55;
  color: rgba(255, 255, 255, 0.5);
}

/* ==================== 智能体 ==================== */
.ai-section {
  padding: 20px;
  border: 1px solid var(--line);
  border-radius: 20px;
  background:
    radial-gradient(560px 180px at 8% 0%, rgba(99, 102, 241, 0.06), transparent 70%),
    #fff;
  box-shadow: var(--card-shadow);
}

.section-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 16px;
}

.section-eyebrow {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: 1.4px;
  color: #6d7cf5;
}

.section-title {
  margin-top: 4px;
  font-size: 19px;
  font-weight: 700;
  color: var(--ink-900);
}

.section-desc {
  margin-top: 4px;
  font-size: 12.5px;
  color: var(--ink-500);
}

.section-count {
  flex-shrink: 0;
  padding: 5px 11px;
  border-radius: 999px;
  background: #f2f4f7;
  font-size: 11.5px;
  color: var(--ink-500);
}

.agent-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
}

.agent-card {
  position: relative;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  min-height: 156px;
  padding: 16px 16px 14px;
  border: 1px solid var(--line);
  border-radius: 16px;
  background: #fff;
  font-family: inherit;
  text-align: left;
  cursor: pointer;
  box-shadow: 0 1px 2px rgba(16, 24, 40, 0.03);
  transition: transform 0.22s ease, box-shadow 0.22s ease, border-color 0.22s ease;
}

.agent-card::before {
  content: '';
  position: absolute;
  inset: 0;
  background: radial-gradient(130px 100px at 100% 0%, var(--accent-soft), transparent 72%);
  opacity: 0.9;
  pointer-events: none;
}

.agent-card:hover {
  transform: translateY(-3px);
  border-color: var(--accent-soft-strong);
  box-shadow: 0 16px 32px -20px var(--accent-shadow);
}

.agent-card:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.agent-top {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: flex-start;
  gap: 8px;
}

.agent-icon {
  width: 42px;
  height: 42px;
  border-radius: 13px;
  display: grid;
  place-items: center;
  color: #fff;
  background: linear-gradient(135deg, var(--accent), var(--accent-deep));
  box-shadow: 0 9px 18px -9px var(--accent);
}

.agent-badge {
  margin-left: 2px;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--accent-soft);
  color: var(--accent);
  font-size: 10px;
  font-weight: 600;
}

.agent-arrow {
  margin-left: auto;
  margin-top: 6px;
  color: #b6bfcc;
  transition: transform 0.2s ease, color 0.2s ease;
}

.agent-card:hover .agent-arrow {
  transform: translateX(4px);
  color: var(--accent);
}

.agent-name {
  position: relative;
  z-index: 1;
  margin-top: 12px;
  font-size: 15px;
  font-weight: 650;
  color: var(--ink-900);
  letter-spacing: 0.1px;
}

.agent-desc {
  position: relative;
  z-index: 1;
  flex: 1;
  margin-top: 5px;
  font-size: 12.5px;
  line-height: 1.6;
  color: var(--ink-500);
}

.agent-foot {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 12px;
}

.agent-tag {
  padding: 2px 7px;
  border-radius: 6px;
  background: #f5f7fa;
  color: var(--ink-500);
  font-size: 10.5px;
}

.agent-usage {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 10.5px;
  color: var(--accent);
  white-space: nowrap;
}

.agent-usage i {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: currentColor;
  box-shadow: 0 0 0 3px var(--accent-soft);
}

/* 主题色 */
.agent-card.accent-indigo {
  --accent: #4f6ef7;
  --accent-deep: #3a52d8;
  --accent-soft: #eef1ff;
  --accent-soft-strong: #c7d2fe;
  --accent-shadow: rgba(79, 110, 247, 0.5);
}
.agent-card.accent-violet {
  --accent: #8b5cf6;
  --accent-deep: #6d3fe0;
  --accent-soft: #f3edff;
  --accent-soft-strong: #ddd0ff;
  --accent-shadow: rgba(139, 92, 246, 0.5);
}
.agent-card.accent-emerald {
  --accent: #10b981;
  --accent-deep: #059669;
  --accent-soft: #e7f8f1;
  --accent-soft-strong: #b5ecd9;
  --accent-shadow: rgba(16, 185, 129, 0.5);
}
.agent-card.accent-amber {
  --accent: #f59e0b;
  --accent-deep: #d97d06;
  --accent-soft: #fef4e2;
  --accent-soft-strong: #fde3ac;
  --accent-shadow: rgba(245, 158, 11, 0.5);
}

/* 我的 AI 用量（横向深色摘要条） */
.usage-card {
  position: relative;
  overflow: hidden;
  display: grid;
  grid-template-columns: minmax(150px, auto) minmax(0, 1fr) auto;
  align-items: center;
  gap: 22px;
  margin-bottom: 14px;
  padding: 16px 20px;
  border-radius: 16px;
  color: #fff;
  background: linear-gradient(160deg, #111c2e 0%, #1b2c47 58%, #233a5e 100%);
  box-shadow: 0 20px 38px -26px rgba(17, 28, 46, 0.8);
}

.usage-card::after {
  content: '';
  position: absolute;
  width: 240px;
  height: 240px;
  right: -100px;
  bottom: -120px;
  background: radial-gradient(circle, rgba(124, 92, 255, 0.5), transparent 66%);
  pointer-events: none;
}

.usage-head {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.usage-eyebrow {
  font-size: 9.5px;
  font-weight: 700;
  letter-spacing: 1.2px;
  color: rgba(255, 255, 255, 0.48);
}

.usage-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.usage-title {
  font-size: 16px;
  font-weight: 700;
  white-space: nowrap;
}

.usage-period {
  flex-shrink: 0;
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  background: rgba(255, 255, 255, 0.09);
  color: #c7d7f5;
  font-size: 10px;
  white-space: nowrap;
}

.usage-metrics {
  position: relative;
  z-index: 1;
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
  margin: 0;
}

.usage-metric {
  padding: 9px 12px;
  border-radius: 11px;
  border: 1px solid rgba(255, 255, 255, 0.08);
  background: rgba(255, 255, 255, 0.06);
}

.usage-value {
  display: block;
  font-size: 18px;
  font-weight: 700;
  letter-spacing: 0.2px;
  line-height: 1.25;
  white-space: nowrap;
}

.usage-label {
  display: block;
  margin-top: 2px;
  font-size: 10.5px;
  color: rgba(255, 255, 255, 0.52);
}

.usage-foot {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 4px;
  font-size: 10.5px;
  color: rgba(255, 255, 255, 0.48);
  white-space: nowrap;
}

.usage-link {
  padding: 0;
  border: none;
  background: none;
  color: #9cc2ff;
  font-family: inherit;
  font-size: 11px;
  cursor: pointer;
  white-space: nowrap;
}

.usage-link:hover {
  color: #fff;
}

/* ==================== 关键数据 ==================== */
.stat-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
}

.stat-card {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 16px 18px;
  border: 1px solid var(--line);
  border-radius: 16px;
  background: #fff;
  box-shadow: var(--card-shadow);
  transition: transform 0.2s ease, box-shadow 0.2s ease;
}

.stat-card:hover {
  transform: translateY(-2px);
  box-shadow: 0 14px 28px -20px rgba(16, 24, 40, 0.35);
}

.stat-icon {
  width: 44px;
  height: 44px;
  border-radius: 13px;
  display: grid;
  place-items: center;
  flex-shrink: 0;
}

.stat-card--blue .stat-icon {
  color: #2f6bff;
  background: #eaf1ff;
}
.stat-card--green .stat-icon {
  color: #059669;
  background: #e6f8f0;
}
.stat-card--orange .stat-icon {
  color: #d97706;
  background: #fef3e2;
}
.stat-card--purple .stat-icon {
  color: #7c4ddb;
  background: #f1eaff;
}

.stat-info {
  min-width: 0;
}

.stat-value {
  font-size: 22px;
  font-weight: 700;
  line-height: 1.15;
  color: var(--ink-900);
  white-space: nowrap;
}

.stat-label {
  margin-top: 2px;
  font-size: 12.5px;
  color: var(--ink-500);
}

/* ==================== 趋势与分布 ==================== */
.charts-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.55fr) minmax(0, 1fr);
  gap: 16px;
}

.chart-card {
  padding: 18px 20px;
  border: 1px solid var(--line);
  border-radius: 16px;
  background: #fff;
  box-shadow: var(--card-shadow);
}

.card-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 18px;
}

.card-title {
  font-size: 15px;
  font-weight: 650;
  color: var(--ink-900);
}

.card-sub {
  margin-top: 2px;
  font-size: 11.5px;
  color: var(--ink-500);
}

.card-chip {
  flex-shrink: 0;
  padding: 3px 9px;
  border-radius: 999px;
  background: #f5f7fa;
  color: var(--ink-500);
  font-size: 10.5px;
  white-space: nowrap;
}

.trend-chart {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 10px;
  height: 184px;
  padding: 0 4px;
}

.trend-col {
  flex: 1;
  min-width: 0;
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
}

.trend-val {
  height: 17px;
  font-size: 11px;
  font-weight: 600;
  color: var(--ink-500);
}

.trend-bar-track {
  flex: 1;
  width: 100%;
  max-width: 44px;
  display: flex;
  align-items: flex-end;
}

.trend-bar {
  width: 100%;
  border-radius: 7px 7px 3px 3px;
  background: linear-gradient(180deg, #8fc2ff, #4f8cff);
  box-shadow: 0 8px 16px -10px rgba(64, 158, 255, 0.7);
  transition: height 0.6s cubic-bezier(0.22, 1, 0.36, 1), filter 0.2s ease;
}

.trend-col.is-today .trend-bar {
  background: linear-gradient(180deg, #9d8bff, #5b6cf5);
  box-shadow: 0 8px 16px -10px rgba(91, 108, 245, 0.75);
}

.trend-bar:hover {
  filter: brightness(1.06);
}

.trend-date {
  margin-top: 8px;
  font-size: 11.5px;
  color: var(--ink-500);
}

.trend-today {
  color: #4f6ef7;
  font-weight: 600;
}

.project-bars {
  display: flex;
  flex-direction: column;
  gap: 14px;
  max-height: 188px;
  overflow-y: auto;
  padding-right: 4px;
}

.project-bar-item {
  display: grid;
  grid-template-columns: minmax(0, 100px) minmax(0, 1fr) 34px;
  align-items: center;
  gap: 10px;
}

.bar-label {
  overflow: hidden;
  font-size: 12.5px;
  color: #475467;
  text-align: right;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.bar-track {
  height: 8px;
  overflow: hidden;
  border-radius: 999px;
  background: #f2f4f7;
}

.bar-fill {
  height: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, #4f8cff, #7c5cff);
  transition: width 0.6s cubic-bezier(0.22, 1, 0.36, 1);
}

.bar-value {
  font-size: 11.5px;
  font-weight: 600;
  color: #475467;
  text-align: right;
}

/* ==================== 响应式 ==================== */
@media (max-width: 1200px) {
  .agent-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 1100px) {
  .usage-card {
    grid-template-columns: 1fr;
    gap: 14px;
  }
  .usage-foot {
    flex-direction: row;
    align-items: center;
    justify-content: space-between;
  }
}

@media (max-width: 992px) {
  .charts-grid {
    grid-template-columns: 1fr;
  }
  .stat-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 768px) {
  .dashboard {
    gap: 14px;
  }
  .hero {
    flex-direction: column;
    align-items: stretch;
    gap: 18px;
    padding: 20px;
    border-radius: 16px;
  }
  .hero-title {
    font-size: 21px;
  }
  .hero-week {
    justify-content: flex-start;
  }
  .trend-chart {
    height: 156px;
    gap: 6px;
  }
}

@media (max-width: 640px) {
  .usage-metrics {
    grid-template-columns: 1fr 1fr;
  }
}

@media (max-width: 520px) {
  .ai-section {
    padding: 16px 14px;
  }
  .section-head {
    flex-direction: column;
    align-items: flex-start;
  }
  .agent-grid {
    grid-template-columns: 1fr;
  }
  .stat-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .stat-card {
    gap: 10px;
    padding: 13px 14px;
  }
  .stat-icon {
    width: 38px;
    height: 38px;
    border-radius: 11px;
  }
  .stat-value {
    font-size: 19px;
  }
  .hero-week {
    padding: 12px 14px;
  }
  .week-ring {
    width: 76px;
    height: 76px;
  }
  .week-ring-inner {
    width: 60px;
    height: 60px;
  }
  .ring-value {
    font-size: 17px;
  }
  .week-copy-tip {
    max-width: 120px;
  }
  .project-bar-item {
    grid-template-columns: minmax(0, 74px) minmax(0, 1fr) 30px;
    gap: 8px;
  }
}
</style>
