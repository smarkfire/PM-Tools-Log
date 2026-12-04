<template>
  <div class="page-container">
    <div class="page-header">
      <div class="header-left">
        <div class="page-title">{{ isTeam ? '团队日志' : '我的日志' }}</div>
        <div class="page-desc">
          {{ isTeam ? '根据您的数据权限展示可见范围内成员的日志' : '我填写的所有工作日志' }}
        </div>
      </div>
      <div v-if="!isMobile" class="header-tools">
        <el-radio-group v-model="viewMode" size="small" @change="onViewModeChange">
          <el-radio-button value="card">
            <el-icon style="margin-right: 4px; vertical-align: -2px"><Grid /></el-icon>卡片
          </el-radio-button>
          <el-radio-button value="list">
            <el-icon style="margin-right: 4px; vertical-align: -2px"><List /></el-icon>列表
          </el-radio-button>
        </el-radio-group>
      </div>
    </div>

    <!-- 筛选 -->
    <el-card shadow="never" class="filter-card">
      <el-form :inline="true" class="responsive-form">
        <el-form-item label="项目">
          <el-select
            v-model="query.projectId"
            placeholder="全部项目"
            clearable
            style="width: 160px"
            @change="loadLogs"
          >
            <el-option v-for="p in projects" :key="p.id" :label="p.name" :value="p.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="成员">
          <el-select
            v-if="isTeam"
            v-model="query.userId"
            placeholder="全部成员"
            clearable
            filterable
            style="width: 140px"
            @change="loadLogs"
          >
            <el-option
              v-for="m in memberOptions"
              :key="m.userId"
              :label="m.displayName"
              :value="m.userId"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="日期">
          <el-date-picker
            v-model="dateRange"
            type="daterange"
            value-format="YYYY-MM-DD"
            range-separator="至"
            start-placeholder="开始日期"
            end-placeholder="结束日期"
            :style="isMobile ? 'width: 100%' : 'width: 240px'"
            @change="loadLogs"
          />
        </el-form-item>
        <el-form-item label="关键词">
          <el-input
            v-model="query.keyword"
            placeholder="搜索日志内容"
            clearable
            style="width: 180px"
            @keyup.enter="loadLogs"
            @clear="loadLogs"
          />
        </el-form-item>
        <el-form-item>
          <el-button type="primary" @click="loadLogs">
            <el-icon><Search /></el-icon>查询
          </el-button>
          <el-button v-if="!isTeam" type="success" @click="$router.push('/logs/write')">
            <el-icon><EditPen /></el-icon>填写日志
          </el-button>
          <el-button v-if="isTeam" :loading="exporting" @click="handleExport">
            <el-icon><Download /></el-icon>导出 Excel
          </el-button>
        </el-form-item>
      </el-form>
    </el-card>

    <!-- 日志列表：桌面表格 / 移动端卡片 -->
    <el-card shadow="never" v-loading="loading">
      <!-- 桌面端表格（列表视图） -->
      <el-table v-if="!isMobile && viewMode === 'list'" :data="logs" stripe>
        <el-table-column prop="log_date" label="日志日期" width="110">
          <template #default="{ row }">{{ formatDateOnly(row.log_date) }}</template>
        </el-table-column>
        <el-table-column label="版本" width="86">
          <template #default="{ row }">
            <el-tag size="small" :type="row.source === 'v2' ? 'success' : 'info'" effect="plain">
              {{ row.source === 'v2' ? '新版' : '旧版' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="得分" width="90">
          <template #default="{ row }">
            <el-tag
              v-if="row.ai_score != null"
              size="small"
              :type="row.ai_score >= 80 ? 'success' : row.ai_score >= 60 ? 'warning' : 'danger'"
              effect="dark"
            >
              {{ row.ai_score }}分
            </el-tag>
            <span v-else class="text-muted">-</span>
          </template>
        </el-table-column>
        <el-table-column prop="user_name" label="成员" width="100" v-if="isTeam" />
        <el-table-column prop="project_name" label="项目" width="140">
          <template #default="{ row }">
            <el-tag v-if="row.project_name" size="small" effect="light">{{ row.project_name }}</el-tag>
            <span v-else class="text-muted">-</span>
          </template>
        </el-table-column>
        <el-table-column label="内容" min-width="300">
          <template #default="{ row }">
            <div class="log-preview">{{ previewText(row) }}</div>
          </template>
        </el-table-column>
        <el-table-column prop="hours" label="工时" width="80">
          <template #default="{ row }">{{ row.hours ? row.hours + 'h' : '-' }}</template>
        </el-table-column>
        <el-table-column label="AI" width="70">
          <template #default="{ row }">
            <el-tag v-if="row.ai_provider" size="small" :type="row.ai_provider === 'qwen' ? 'primary' : 'success'">
              {{ row.ai_provider === 'qwen' ? '千问' : 'DS' }}
            </el-tag>
            <span v-else class="text-muted">-</span>
          </template>
        </el-table-column>
        <el-table-column label="数据时间" width="170">
          <template #default="{ row }">
            <span class="log-datetime">{{ formatDateTime(row.created_at) }}</span>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="170" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" size="small" @click="viewLog(row)">查看</el-button>
            <el-button
              v-if="row.user_id === userStore.user?.id && canDirectEdit(row)"
              link
              type="primary"
              size="small"
              @click="handleEditLog(row)"
            >
              编辑
            </el-button>
            <el-button
              v-else-if="row.user_id === userStore.user?.id && row.edit_approval_status === 'pending'"
              link
              type="info"
              size="small"
              disabled
            >
              审批中
            </el-button>
            <el-button
              v-else-if="row.user_id === userStore.user?.id"
              link
              type="warning"
              size="small"
              @click="handleApplyEdit(row)"
            >
              申请编辑
            </el-button>
            <el-button
              v-if="row.user_id === userStore.user?.id && isInCurrentWeek(row.log_date)"
              link
              type="danger"
              size="small"
              @click="handleDelete(row)"
            >
              删除
            </el-button>
          </template>
        </el-table-column>
      </el-table>

      <!-- 卡片视图（可切换 / 移动端固定） -->
      <div v-else class="log-cards">
        <div
          v-for="log in logs"
          :key="log.id"
          class="log-card"
          :class="accentClass(log.ai_score)"
          @click="viewLog(log)"
        >
          <div class="card-top">
            <span class="card-date">{{ formatDateOnly(log.log_date) }}</span>
            <span class="score-badge" :class="scoreClass(log.ai_score)">
              {{ log.ai_score != null ? log.ai_score + ' 分' : '未评分' }}
            </span>
          </div>
          <div v-if="log.project_name || isTeam" class="card-projects">
            <el-tag v-if="log.project_name" size="small" effect="light">{{ log.project_name }}</el-tag>
            <el-tag v-if="isTeam" size="small" type="info" effect="plain">{{ log.user_name }}</el-tag>
            <el-tag
              size="small"
              :type="log.source === 'v2' ? 'success' : 'info'"
              effect="plain"
            >
              {{ log.source === 'v2' ? '新版填报' : '旧版填报' }}
            </el-tag>
          </div>
          <div class="card-preview">{{ previewText(log) }}</div>
          <div class="card-foot">
            <span v-if="log.hours" class="card-hours">{{ log.hours }}h</span>
            <el-tag v-if="log.ai_provider" size="small" :type="log.ai_provider === 'qwen' ? 'primary' : 'success'">
              {{ log.ai_provider === 'qwen' ? '千问' : 'DS' }}
            </el-tag>
            <span class="card-time">{{ formatDateTime(log.created_at) }}</span>
          </div>
          <div v-if="log.user_id === userStore.user?.id" class="card-actions" @click.stop>
            <el-button
              v-if="canDirectEdit(log)"
              link
              type="primary"
              size="small"
              @click="handleEditLog(log)"
            >
              编辑
            </el-button>
            <el-button v-else-if="log.edit_approval_status === 'pending'" link type="info" size="small" disabled>
              审批中
            </el-button>
            <el-button v-else link type="warning" size="small" @click="handleApplyEdit(log)">
              申请编辑
            </el-button>
            <el-button v-if="isInCurrentWeek(log.log_date)" link type="danger" size="small" @click="handleDelete(log)">
              删除
            </el-button>
          </div>
        </div>
        <el-empty v-if="!loading && logs.length === 0" description="暂无日志" :image-size="80" />
      </div>

      <!-- 分页 -->
      <div class="pagination-wrap">
        <el-pagination
          v-model:current-page="query.page"
          v-model:page-size="query.pageSize"
          :total="total"
          :page-sizes="[10, 20, 50]"
          layout="total, sizes, prev, pager, next"
          background
          @current-change="loadLogs"
          @size-change="loadLogs"
        />
      </div>
    </el-card>

    <!-- 日志详情对话框 -->
    <el-dialog v-model="detailVisible" title="日志详情" :width="isMobile ? '92%' : '700px'" top="6vh">
      <template v-if="currentLog">
        <el-descriptions :column="isMobile ? 1 : 3" border size="small" class="detail-desc">
          <el-descriptions-item label="日志日期">{{ formatDateOnly(currentLog.log_date) }}</el-descriptions-item>
          <el-descriptions-item label="成员">{{ currentLog.user_name }}</el-descriptions-item>
          <el-descriptions-item label="项目">{{ currentLog.project_name || '-' }}</el-descriptions-item>
          <el-descriptions-item label="填报版本">
            <el-tag size="small" :type="currentLog.source === 'v2' ? 'success' : 'info'" effect="plain">
              {{ currentLog.source === 'v2' ? '新版填报（对话式）' : '旧版填报' }}
            </el-tag>
          </el-descriptions-item>
          <el-descriptions-item label="工时">
            {{ currentLog.hours ? currentLog.hours + ' 小时' : '-' }}
          </el-descriptions-item>
          <el-descriptions-item label="数据时间" :span="isMobile ? 1 : 2">
            {{ formatDateTime(currentLog.created_at) }}
          </el-descriptions-item>
          <el-descriptions-item label="AI 优化">
            <el-tag v-if="currentLog.ai_provider" size="small" :type="currentLog.ai_provider === 'qwen' ? 'primary' : 'success'">
              {{ currentLog.ai_provider === 'qwen' ? '通义千问' : 'DeepSeek' }}
            </el-tag>
            <span v-else>未优化</span>
          </el-descriptions-item>
        </el-descriptions>

        <template v-if="currentLog.optimized_content">
          <div class="section-title">AI 优化后内容</div>
          <div class="log-content">
            <MdPreview :content="currentLog.optimized_content" />
          </div>
          <div class="section-title">原始内容</div>
          <div class="log-content original">{{ currentLog.content }}</div>
        </template>
        <template v-else>
          <div class="section-title">日志内容</div>
          <div class="log-content">
            <MdPreview :content="currentLog.content" />
          </div>
        </template>
      </template>
      <template #footer>
        <el-button
          v-if="currentLog && currentLog.user_id === userStore.user?.id && canDirectEdit(currentLog)"
          type="primary"
          @click="handleEditLog(currentLog)"
        >
          编辑此日志
        </el-button>
        <el-button
          v-else-if="currentLog && currentLog.user_id === userStore.user?.id && currentLog.edit_approval_status === 'pending'"
          type="info"
          disabled
        >
          修改申请审批中
        </el-button>
        <el-button
          v-else-if="currentLog && currentLog.user_id === userStore.user?.id"
          type="warning"
          @click="handleApplyEdit(currentLog)"
        >
          申请编辑
        </el-button>
        <el-button @click="detailVisible = false">关闭</el-button>
      </template>
    </el-dialog>

    <!-- 跨周修改申请弹窗 -->
    <el-dialog v-model="applyVisible" title="申请修改已过期的日志" :width="isMobile ? '92%' : '480px'">
      <el-alert
        type="warning"
        :closable="false"
        show-icon
        title="该日志已超过本周"
        description="本周过后修改需经上级领导审批。请填写修改原因提交申请，审批通过后即可修改（仅可修改一次）。"
        style="margin-bottom: 16px"
      />
      <el-form label-position="top">
        <el-form-item label="修改原因" required>
          <el-input
            v-model="applyForm.reason"
            type="textarea"
            :rows="4"
            placeholder="请说明为什么需要修改这篇日志"
            maxlength="500"
            show-word-limit
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="applyVisible = false">取消</el-button>
        <el-button type="primary" :loading="applySubmitting" @click="submitApply">提交申请</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { logApi, projectApi, approvalApi } from '../../api';
import { useUserStore } from '../../stores/user';
import { useAppStore } from '../../stores/app';
import { isInCurrentWeek, formatDateTime } from '../../utils/date';
import MdPreview from '../../components/MdPreview.vue';
import type { Project, WorkLog, ProjectMember } from '../../types';

const route = useRoute();
const router = useRouter();
const userStore = useUserStore();
const appStore = useAppStore();

const isMobile = computed(() => appStore.isMobile);
const isTeam = computed(() => route.path === '/logs/all');

// 视图切换：列表 / 卡片（记忆用户选择；移动端固定卡片）
const VIEW_KEY = 'matelog_loglist_view';
const viewMode = ref<'card' | 'list'>(
  localStorage.getItem(VIEW_KEY) === 'card' ? 'card' : 'list'
);
function onViewModeChange() {
  localStorage.setItem(VIEW_KEY, viewMode.value);
}

/** 得分徽章配色 */
function scoreClass(s: number | null | undefined) {
  if (s == null) return 'score-none';
  if (s >= 80) return 'score-high';
  if (s >= 60) return 'score-mid';
  return 'score-low';
}

/** 卡片左侧得分色条 */
function accentClass(s: number | null | undefined) {
  if (s == null) return '';
  if (s >= 80) return 'accent-high';
  if (s >= 60) return 'accent-mid';
  return 'accent-low';
}

const logs = ref<WorkLog[]>([]);
const total = ref(0);
const loading = ref(false);
const projects = ref<Project[]>([]);
const memberOptions = ref<ProjectMember[]>([]);
const dateRange = ref<[string, string] | null>(null);

const query = reactive({
  projectId: undefined as number | undefined,
  userId: undefined as number | undefined,
  keyword: '',
  page: 1,
  pageSize: 20,
});

const detailVisible = ref(false);
const currentLog = ref<WorkLog | null>(null);
const exporting = ref(false);

/** 导出当前筛选条件下的日志为 Excel（数据权限与列表一致） */
async function handleExport() {
  exporting.value = true;
  try {
    const params: any = {
      keyword: query.keyword || undefined,
      projectId: query.projectId || undefined,
    };
    if (isTeam.value && query.userId) params.userId = query.userId;
    if (!isTeam.value) params.userId = userStore.user?.id;
    if (dateRange.value) {
      params.startDate = dateRange.value[0];
      params.endDate = dateRange.value[1];
    }
    const blob = (await logApi.exportLogs(params)) as unknown as Blob;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `工作日志_${formatDateOnly(new Date().toISOString())}.xlsx`;
    a.click();
    URL.revokeObjectURL(url);
    ElMessage.success('导出成功');
  } finally {
    exporting.value = false;
  }
}

function previewText(log: WorkLog) {
  const text = log.optimized_content || log.content;
  return text.length > 100 ? text.slice(0, 100) + '...' : text;
}

/** 日志日期：仅取年月日（YYYY-MM-DD），去掉可能带出的时间部分 */
function formatDateOnly(d?: string) {
  return d ? d.slice(0, 10) : '-';
}

async function loadLogs() {
  loading.value = true;
  try {
    const params: any = {
      page: query.page,
      pageSize: query.pageSize,
      keyword: query.keyword || undefined,
      projectId: query.projectId || undefined,
    };
    if (isTeam.value && query.userId) params.userId = query.userId;
    if (!isTeam.value) {
      params.userId = userStore.user?.id;
      // 旧版"我的日志"只展示旧版填报（v1）的日志；新版对话式日志在"我的日志·新版"查看
      params.source = 'v1';
    }
    if (dateRange.value) {
      params.startDate = dateRange.value[0];
      params.endDate = dateRange.value[1];
    }
    const res = await logApi.list(params);
    logs.value = res.data.list || [];
    total.value = res.data.total || 0;
  } finally {
    loading.value = false;
  }
}

function viewLog(log: WorkLog) {
  currentLog.value = log;
  detailVisible.value = true;
}

// ==================== 编辑与跨周审批 ====================
const applyVisible = ref(false);
const applySubmitting = ref(false);
const applyForm = reactive({ reason: '' });
const applyTarget = ref<WorkLog | null>(null);

/**
 * 是否可直接编辑：
 * 总监/系统管理员任意编辑；本周内（周一至周日）的日志直接编辑；
 * 跨周日志需有审批通过的修改申请（通过后仅可修改一次，保存后失效）
 */
function canDirectEdit(log: WorkLog): boolean {
  if (userStore.isDirector) return true;
  if (isInCurrentWeek(log.log_date)) return true;
  return log.edit_approval_status === 'approved';
}

/** 编辑自己的日志：可编辑的直接进编辑页；跨周未获批的转申请流程 */
function handleEditLog(log: WorkLog) {
  if (log.user_id !== userStore.user?.id) {
    ElMessage.warning('只能编辑自己的日志');
    return;
  }
  if (!canDirectEdit(log)) {
    handleApplyEdit(log);
    return;
  }
  detailVisible.value = false;
  router.push(`/logs/write?date=${String(log.log_date).slice(0, 10)}`);
}

/** 申请修改跨周日志（已有待审批申请时提示，避免重复提交） */
function handleApplyEdit(log: WorkLog) {
  if (log.user_id !== userStore.user?.id) return;
  if (log.edit_approval_status === 'pending') {
    ElMessage.info('该日志已有待审批的修改申请，请等待审批结果');
    return;
  }
  applyTarget.value = log;
  applyForm.reason = '';
  detailVisible.value = false;
  applyVisible.value = true;
}

async function submitApply() {
  if (!applyForm.reason.trim()) {
    ElMessage.warning('请填写修改原因');
    return;
  }
  applySubmitting.value = true;
  try {
    await approvalApi.create({
      targetType: 'log',
      targetId: applyTarget.value!.id,
      reason: applyForm.reason.trim(),
    });
    ElMessage.success('申请已提交，等待上级审批');
    applyVisible.value = false;
  } finally {
    applySubmitting.value = false;
  }
}

async function handleDelete(log: WorkLog) {
  await ElMessageBox.confirm('确定要删除这条日志吗？', '提示', { type: 'warning' });
  await logApi.remove(log.id);
  ElMessage.success('删除成功');
  loadLogs();
}

onMounted(async () => {
  await loadLogs();
  // 加载项目与成员选项（用于筛选）
  try {
    const projectRes = await projectApi.list();
    projects.value = projectRes.data || [];
    // 成员选项：从所有可见项目的成员中聚合去重
    const map = new Map<number, ProjectMember>();
    projects.value.forEach((p) => {
      (p.members || []).forEach((m) => {
        if (!map.has(m.userId)) map.set(m.userId, m);
      });
    });
    memberOptions.value = [...map.values()];
  } catch {
    // 忽略
  }
});
</script>

<style scoped>
.log-preview {
  color: var(--text-regular);
  font-size: 13px;
  line-height: 1.5;
}

/* ==================== 卡片视图（与新版我的日志一致） ==================== */
.page-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.header-left {
  flex: 1;
  min-width: 0;
}

.header-tools {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.log-cards {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
  gap: 14px;
}

.log-card {
  position: relative;
  overflow: hidden;
  background: var(--bg-card, #fff);
  border: 1px solid var(--border-lighter, #ebeef5);
  border-radius: 12px;
  padding: 14px 16px 12px 20px;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-height: 150px;
  box-shadow: var(--shadow-sm);
  transition: box-shadow 0.2s, transform 0.2s, border-color 0.2s;
}

/* 左侧得分色条 */
.log-card::before {
  content: '';
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  width: 4px;
  background: #d4d7de;
}

.log-card.accent-high::before {
  background: #2e9e5b;
}

.log-card.accent-mid::before {
  background: #cf8a2a;
}

.log-card.accent-low::before {
  background: #d65a5a;
}

.log-card:hover {
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.08);
  transform: translateY(-2px);
  border-color: var(--primary-color, #409eff);
}

.card-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.card-date {
  font-size: 15px;
  font-weight: 600;
  color: var(--text-primary);
}

.score-badge {
  font-size: 12px;
  font-weight: 600;
  padding: 2px 10px;
  border-radius: 999px;
  flex-shrink: 0;
}

.score-high {
  background: #e8f7ee;
  color: #2e9e5b;
}

.score-mid {
  background: #fdf3e7;
  color: #cf8a2a;
}

.score-low {
  background: #fdeaea;
  color: #d65a5a;
}

.score-none {
  background: #f0f2f5;
  color: #909399;
}

.card-projects {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.card-preview {
  color: var(--text-regular);
  font-size: 13px;
  line-height: 1.6;
  flex: 1;
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}

.card-foot {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: var(--text-secondary);
}

.card-hours {
  font-weight: 600;
  color: var(--text-regular);
}

.card-time {
  margin-left: auto;
  font-size: 12px;
  color: var(--text-placeholder);
}

.card-actions {
  display: flex;
  align-items: center;
  gap: 2px;
  border-top: 1px dashed var(--border-lighter, #ebeef5);
  padding-top: 6px;
  min-height: 24px;
}

/* 详情 */
.detail-desc {
  margin-bottom: 16px;
}

.section-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary);
  margin: 14px 0 8px;
}

.log-content {
  background: #f8f9fb;
  border-radius: var(--radius-lg);
  padding: 14px;
  font-size: 13px;
  line-height: 1.7;
  word-break: break-word;
  max-height: 300px;
  overflow-y: auto;
}

.log-content.original {
  color: var(--text-secondary);
  white-space: pre-wrap;
}
</style>
