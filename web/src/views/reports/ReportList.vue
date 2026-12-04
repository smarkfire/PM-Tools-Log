<template>
  <div class="page-container">
    <div class="page-header">
      <div class="page-title">报告中心</div>
      <div class="page-desc">使用 AI 基于工作日志生成个人/项目周报月报</div>
    </div>

    <!-- 生成入口 -->
    <el-card shadow="never" class="filter-card">
      <div class="generate-bar">
        <el-button type="primary" @click="showGenerateDialog('weekly')">
          <el-icon><Calendar /></el-icon>生成周报
        </el-button>
        <el-button type="primary" plain @click="showGenerateDialog('monthly')">
          <el-icon><Calendar /></el-icon>生成月报
        </el-button>
        <span class="generate-tip">个人报告随时可生成；项目报告需总监/项目经理权限</span>
      </div>
    </el-card>

    <!-- 报告列表 -->
    <el-card shadow="never" v-loading="loading">
      <template #header>
        <div class="list-header">
          <span>历史报告</span>
          <el-radio-group v-model="filterType" size="small" @change="loadReports">
            <el-radio-button value="">全部</el-radio-button>
            <el-radio-button value="weekly">周报</el-radio-button>
            <el-radio-button value="monthly">月报</el-radio-button>
          </el-radio-group>
        </div>
      </template>

      <el-table v-if="!isMobile" :data="reports" stripe>
        <el-table-column label="类型" width="80">
          <template #default="{ row }">
            <el-tag :type="row.type === 'weekly' ? 'primary' : 'warning'" size="small">
              {{ row.type === 'weekly' ? '周报' : '月报' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="范围" width="100">
          <template #default="{ row }">
            <el-tag :type="scopeTagType(row.scope)" size="small" effect="light">
              {{ scopeLabel(row.scope) }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="对象" min-width="140">
          <template #default="{ row }">
            {{ scopeTarget(row) }}
          </template>
        </el-table-column>
        <el-table-column label="周期" width="180">
          <template #default="{ row }">
            {{ formatDateOnly(row.period_start) }} ~ {{ formatDateOnly(row.period_end) }}
          </template>
        </el-table-column>
        <el-table-column prop="generator_name" label="生成人" width="100" />
        <el-table-column label="AI" width="80">
          <template #default="{ row }">
            <el-tag v-if="row.ai_provider" size="small" :type="row.ai_provider === 'qwen' ? 'primary' : 'success'">
              {{ row.ai_provider === 'qwen' ? '千问' : 'DS' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="生成时间" width="160">
          <template #default="{ row }">{{ formatTime(row.created_at) }}</template>
        </el-table-column>
        <el-table-column label="操作" width="140" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" size="small" @click="viewReport(row)">查看</el-button>
            <el-button link type="danger" size="small" @click="handleDelete(row)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>

      <!-- 移动端卡片 -->
      <div v-else class="mobile-report-list">
        <div v-for="r in reports" :key="r.id" class="mobile-report-item item-card is-clickable" @click="viewReport(r)">
          <div class="report-top">
            <el-tag :type="r.type === 'weekly' ? 'primary' : 'warning'" size="small">
              {{ r.type === 'weekly' ? '周报' : '月报' }}
            </el-tag>
            <el-tag :type="scopeTagType(r.scope)" size="small" effect="light">
              {{ scopeLabel(r.scope) }}
            </el-tag>
            <span class="report-time">{{ formatTime(r.created_at) }}</span>
          </div>
          <div class="report-subject">
            {{ scopeTarget(r) }}
          </div>
          <div class="report-period">{{ formatDateOnly(r.period_start) }} ~ {{ formatDateOnly(r.period_end) }}</div>
        </div>
        <el-empty v-if="!loading && reports.length === 0" description="暂无报告" />
      </div>

      <div class="pagination-wrap">
        <el-pagination
          v-model:current-page="page"
          :page-size="20"
          :total="total"
          layout="total, prev, pager, next"
          background
          @current-change="loadReports"
        />
      </div>
    </el-card>

    <!-- 生成报告对话框 -->
    <el-dialog v-model="generateVisible" :title="`生成${typeLabel}`" :width="isMobile ? '92%' : '520px'">
      <el-form label-position="top">
        <el-form-item label="报告范围">
          <el-radio-group v-model="generateForm.scope">
            <el-radio-button value="personal">个人{{ typeLabel }}</el-radio-button>
            <el-radio-button value="group" :disabled="!canGenerateGroup">小组{{ typeLabel }}</el-radio-button>
            <el-radio-button value="project" :disabled="!canGenerateProject">项目{{ typeLabel }}</el-radio-button>
          </el-radio-group>
        </el-form-item>

        <el-form-item v-if="generateForm.scope === 'group'" label="选择小组">
          <el-select v-model="generateForm.groupId" placeholder="请选择小组（项目成员均可生成）" style="width: 100%">
            <el-option
              v-for="g in ledGroups"
              :key="g.groupId"
              :label="`${g.projectName} / ${g.groupName}`"
              :value="g.groupId"
            />
          </el-select>
          <div class="form-tip">
            汇总该小组成员本期的工作日志（含跨组协作时标记到本组的内容），生成小组{{ typeLabel }}
          </div>
        </el-form-item>

        <el-form-item v-if="generateForm.scope === 'project'" label="选择项目">
          <el-select v-model="generateForm.projectId" placeholder="请选择项目" style="width: 100%">
            <el-option
              v-for="p in managedProjects"
              :key="p.id"
              :label="p.name"
              :value="p.id"
            />
          </el-select>
        </el-form-item>

        <el-form-item v-if="generateForm.scope === 'project'" label="选择小组（可选，为该小组单独生成）">
          <el-select
            v-model="generateForm.groupId"
            :placeholder="currentProjectGroups.length ? '不选则统计整个项目' : '该项目下暂无小组'"
            :disabled="!currentProjectGroups.length"
            clearable
            style="width: 100%"
          >
            <el-option v-for="g in currentProjectGroups" :key="g.id" :label="g.name" :value="g.id" />
          </el-select>
        </el-form-item>

        <el-form-item
          v-if="generateForm.scope === 'personal' && canGenerateForOthers"
          label="为谁生成（默认为自己）"
        >
          <el-select
            v-model="generateForm.targetUserId"
            placeholder="自己"
            clearable
            filterable
            style="width: 100%"
          >
            <el-option
              v-for="m in visibleMembers"
              :key="m.userId"
              :label="m.displayName"
              :value="m.userId"
            />
          </el-select>
        </el-form-item>

        <el-form-item label="周期模式">
          <el-radio-group v-model="generateForm.periodMode">
            <el-radio-button value="auto">按{{ typeLabel }}自动推算</el-radio-button>
            <el-radio-button value="custom">自定义范围</el-radio-button>
          </el-radio-group>
        </el-form-item>

        <el-form-item v-if="generateForm.periodMode === 'auto'" :label="`基准日期（确定${typeLabel}周期）`">
          <el-date-picker
            v-model="generateForm.date"
            type="date"
            value-format="YYYY-MM-DD"
            placeholder="选择周期内的任意日期"
            style="width: 100%"
          />
        </el-form-item>

        <el-form-item v-else label="日期范围">
          <el-date-picker
            v-model="generateForm.customRange"
            type="daterange"
            value-format="YYYY-MM-DD"
            range-separator="至"
            start-placeholder="开始日期"
            end-placeholder="结束日期"
            style="width: 100%"
          />
        </el-form-item>

        <el-form-item v-if="generateForm.scope === 'project' && !generateForm.groupId" label="呈现方式">
          <el-radio-group v-model="generateForm.groupBy">
            <el-radio-button value="group">按小组分组</el-radio-button>
            <el-radio-button value="flat">汇总平铺</el-radio-button>
          </el-radio-group>
          <div class="form-tip" v-if="generateForm.groupBy === 'group'">
            报告将按项目小组分节展示各组工作、投入工时与风险，并列出本期无日志的小组
          </div>
        </el-form-item>

        <el-form-item label="AI 引擎">
          <el-radio-group v-model="generateForm.provider">
            <el-radio-button value="qwen" :disabled="!providers.qwenConfigured">通义千问</el-radio-button>
            <el-radio-button value="deepseek" :disabled="!providers.deepseekConfigured">DeepSeek</el-radio-button>
          </el-radio-group>
        </el-form-item>

        <el-form-item label="自定义提示词（可选）">
          <el-select v-model="generateForm.promptId" placeholder="使用默认提示词" clearable style="width: 100%">
            <el-option
              v-for="p in prompts"
              :key="p.id"
              :label="p.name + (p.is_default ? '（默认）' : '')"
              :value="p.id"
            />
          </el-select>
        </el-form-item>
      </el-form>

      <el-alert
        v-if="!providers.qwenConfigured && !providers.deepseekConfigured"
        type="warning"
        :closable="false"
        title="服务端未配置 AI API Key，无法生成"
        class="ai-warning"
      />

      <template #footer>
        <el-button @click="generateVisible = false">取消</el-button>
        <el-button
          type="primary"
          :loading="generating"
          :disabled="!providers.qwenConfigured && !providers.deepseekConfigured"
          @click="handleGenerate"
        >
          {{ generating ? 'AI 生成中...' : '开始生成' }}
        </el-button>
      </template>
    </el-dialog>

    <!-- 生成中的动画提示框 -->
    <el-dialog
      v-model="genLoadingVisible"
      title="AI 生成报告"
      width="min(92vw, 420px)"
      top="30vh"
      :show-close="false"
      :close-on-click-modal="false"
      :close-on-press-escape="false"
    >
      <div class="review-loading">
        <el-icon class="review-spin"><Loading /></el-icon>
        <div class="review-loading-text">
          <div class="review-loading-title">AI 正在生成{{ typeLabel }}…</div>
          <div class="review-loading-step">{{ genStep }}</div>
        </div>
      </div>
    </el-dialog>

    <!-- 报告详情对话框 -->
    <el-dialog v-model="detailVisible" title="报告详情" :width="isMobile ? '94%' : '760px'" top="4vh">
      <template v-if="currentReport">
        <el-descriptions :column="isMobile ? 1 : 3" border size="small" class="detail-desc">
          <el-descriptions-item label="类型">
            {{ currentReport.type === 'weekly' ? '周报' : '月报' }}
          </el-descriptions-item>
          <el-descriptions-item label="范围">
            {{ scopeLabel(currentReport.scope) }}：{{ scopeTarget(currentReport) }}
          </el-descriptions-item>
          <el-descriptions-item label="周期">
            {{ formatDateOnly(currentReport.period_start) }} ~ {{ formatDateOnly(currentReport.period_end) }}
          </el-descriptions-item>
        </el-descriptions>
        <div class="report-content">
          <MdPreview :content="currentReport.content" />
        </div>
      </template>
      <template #footer>
        <el-button
          v-if="currentReport && currentReport.user_id === userStore.user?.id"
          type="primary"
          @click="handleEditReport"
        >
          编辑此报告
        </el-button>
        <el-button @click="detailVisible = false">关闭</el-button>
      </template>
    </el-dialog>

    <!-- 编辑报告对话框 -->
    <el-dialog v-model="editVisible" title="编辑报告内容（Markdown）" :width="isMobile ? '94%' : '860px'" top="4vh">
      <el-row :gutter="12">
        <el-col :xs="24" :md="12">
          <div class="edit-label">编辑（Markdown 格式）</div>
          <el-input v-model="editForm.content" type="textarea" :rows="18" class="edit-textarea" />
        </el-col>
        <el-col :xs="24" :md="12" class="edit-preview-col">
          <div class="edit-label">预览</div>
          <div class="edit-preview">
            <MdPreview :content="editForm.content" />
          </div>
        </el-col>
      </el-row>
      <template #footer>
        <el-button @click="editVisible = false">取消</el-button>
        <el-button type="primary" :loading="editSaving" @click="saveEdit">保存修改</el-button>
      </template>
    </el-dialog>

    <!-- 跨周修改申请弹窗 -->
    <el-dialog v-model="applyVisible" title="申请修改已过期的报告" :width="isMobile ? '92%' : '480px'">
      <el-alert
        type="warning"
        :closable="false"
        show-icon
        title="该报告已超过本周"
        description="本周过后修改需经上级领导审批。请填写修改原因提交申请，审批通过后即可修改（仅可修改一次）。"
        style="margin-bottom: 16px"
      />
      <el-form label-position="top">
        <el-form-item label="修改原因" required>
          <el-input
            v-model="applyForm.reason"
            type="textarea"
            :rows="4"
            placeholder="请说明为什么需要修改这份报告"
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
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { reportApi, projectApi, promptApi, chatApi, approvalApi } from '../../api';
import { useUserStore } from '../../stores/user';
import { useAppStore } from '../../stores/app';
import { timestampInCurrentWeek } from '../../utils/date';
import MdPreview from '../../components/MdPreview.vue';
import type { Report, Project, UserPrompt, ProjectMember } from '../../types';

const userStore = useUserStore();
const appStore = useAppStore();
const isMobile = computed(() => appStore.isMobile);

const reports = ref<Report[]>([]);
const total = ref(0);
const page = ref(1);
const loading = ref(false);
const filterType = ref('');

const projects = ref<Project[]>([]);
const prompts = ref<UserPrompt[]>([]);
const providers = reactive({ qwenConfigured: false, deepseekConfigured: false });

const generateVisible = ref(false);
const generating = ref(false);
// 本地时区的今天（toISOString 是 UTC，东八区 0-8 点会取到昨天）
const localToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const genLoadingVisible = ref(false);

// 生成动作提示：轮换展示当前正在做的步骤
const GEN_STEPS = [
  '正在汇总周期内的日志数据…',
  '正在读取项目与小组信息…',
  'AI 正在撰写报告章节…',
  '正在润色排版并生成结论…',
];
const genStep = ref(GEN_STEPS[0]);
let genStepTimer: number | undefined;

function startGenSteps() {
  stopGenSteps();
  let i = 0;
  genStep.value = GEN_STEPS[0];
  genStepTimer = window.setInterval(() => {
    i = Math.min(i + 1, GEN_STEPS.length - 1);
    genStep.value = GEN_STEPS[i];
  }, 2600);
}

function stopGenSteps() {
  if (genStepTimer) {
    clearInterval(genStepTimer);
    genStepTimer = undefined;
  }
}
const reportType = ref<'weekly' | 'monthly'>('weekly');
const generateForm = reactive({
  scope: 'personal' as 'personal' | 'project' | 'group',
  projectId: undefined as number | undefined,
  /** 项目报告可指定小组（可选），为该小组单独生成 */
  groupId: undefined as number | undefined,
  targetUserId: undefined as number | undefined,
  periodMode: 'auto' as 'auto' | 'custom',
  date: localToday(),
  customRange: null as [string, string] | null,
  /** 项目报告呈现方式：group=按小组分组，flat=汇总平铺 */
  groupBy: 'group' as 'group' | 'flat',
  provider: 'qwen',
  promptId: undefined as number | undefined,
});

function scopeLabel(s: string) {
  return s === 'project' ? '项目' : s === 'group' ? '小组' : '个人';
}

function scopeTagType(s: string) {
  return s === 'project' ? 'danger' : s === 'group' ? 'warning' : 'success';
}

function scopeTarget(row: any) {
  if (row.scope === 'project') {
    return row.group_name ? `${row.project_name} · ${row.group_name}` : row.project_name;
  }
  if (row.scope === 'group') return row.group_name || row.project_name;
  return row.target_name || '我';
}

const detailVisible = ref(false);
const currentReport = ref<Report | null>(null);

const typeLabel = computed(() => (reportType.value === 'weekly' ? '周报' : '月报'));

// 我管理的项目（可生成项目报告）
const managedProjects = computed(() =>
  projects.value.filter((p) => userStore.isDirector || p.myRole === 'manager')
);

const canGenerateProject = computed(() => managedProjects.value.length > 0);

// 我可生成小组报告的小组：项目全体成员均可（限本人参与的项目；总监全部）
const ledGroups = computed(() => {
  const result: { projectId: number; projectName: string; groupId: number; groupName: string }[] = [];
  projects.value.forEach((p) => {
    if (!userStore.isDirector && !p.myRole) return;
    (p.groups || []).forEach((g) => {
      result.push({ projectId: p.id, projectName: p.name, groupId: g.id, groupName: g.name });
    });
  });
  return result;
});

const canGenerateGroup = computed(() => ledGroups.value.length > 0);

// 当前所选项目的小组（项目报告可为单个小组生成）——随所选项目联动
const currentProjectGroups = computed(
  () => projects.value.find((p) => p.id === generateForm.projectId)?.groups || []
);

// 切换项目时清空已选小组，避免小组与项目不匹配
watch(
  () => generateForm.projectId,
  () => {
    generateForm.groupId = undefined;
  }
);

// 权限范围内成员（可为他人生成个人报告）
const canGenerateForOthers = computed(() => {
  const role = userStore.user?.role;
  return role === 'director' || role === 'admin' || role === 'manager' || role === 'leader';
});

const visibleMembers = computed(() => {
  const map = new Map<number, ProjectMember>();
  projects.value.forEach((p) => {
    (p.members || []).forEach((m) => {
      if (!map.has(m.userId)) map.set(m.userId, m);
    });
  });
  return [...map.values()];
});

function formatTime(t: string) {
  return new Date(t).toLocaleString('zh-CN', { hour12: false });
}

/** 周期起止为 ISO 时间戳，仅展示日期部分 */
function formatDateOnly(t: string) {
  return String(t).slice(0, 10);
}

// ==================== 编辑与跨周审批 ====================
const editVisible = ref(false);
const editSaving = ref(false);
const editForm = reactive({ content: '' });

const applyVisible = ref(false);
const applySubmitting = ref(false);
const applyForm = reactive({ reason: '' });

/** 编辑自己生成的报告：本周内直接编辑；跨周需审批（总监除外） */
function handleEditReport() {
  if (!currentReport.value) return;
  if (currentReport.value.user_id !== userStore.user?.id) {
    ElMessage.warning('只能编辑自己生成的报告');
    return;
  }
  const inWeek =
    timestampInCurrentWeek(currentReport.value.created_at) || userStore.isDirector;
  if (!inWeek) {
    applyForm.reason = '';
    detailVisible.value = false;
    applyVisible.value = true;
    return;
  }
  editForm.content = currentReport.value.content;
  detailVisible.value = false;
  editVisible.value = true;
}

async function saveEdit() {
  if (!editForm.content.trim()) {
    ElMessage.warning('报告内容不能为空');
    return;
  }
  editSaving.value = true;
  try {
    const res = await reportApi.update(currentReport.value!.id, { content: editForm.content });
    ElMessage.success('报告已更新');
    editVisible.value = false;
    currentReport.value = res.data;
    detailVisible.value = true;
    loadReports();
  } finally {
    editSaving.value = false;
  }
}

async function submitApply() {
  if (!applyForm.reason.trim()) {
    ElMessage.warning('请填写修改原因');
    return;
  }
  applySubmitting.value = true;
  try {
    await approvalApi.create({
      targetType: 'report',
      targetId: currentReport.value!.id,
      reason: applyForm.reason.trim(),
    });
    ElMessage.success('申请已提交，等待上级审批');
    applyVisible.value = false;
  } finally {
    applySubmitting.value = false;
  }
}

function showGenerateDialog(type: 'weekly' | 'monthly') {
  reportType.value = type;
  generateForm.scope = 'personal';
  generateForm.projectId = undefined;
  generateForm.groupId = undefined;
  generateForm.targetUserId = undefined;
  generateForm.periodMode = 'auto';
  generateForm.date = localToday();
  generateForm.customRange = null;
  generateForm.groupBy = 'group';
  if (!providers.qwenConfigured && providers.deepseekConfigured) {
    generateForm.provider = 'deepseek';
  } else {
    generateForm.provider = 'qwen';
  }
  generateVisible.value = true;
}

async function handleGenerate() {
  if (generateForm.scope === 'project' && !generateForm.projectId) {
    ElMessage.warning('请选择项目');
    return;
  }
  if (generateForm.scope === 'group' && !generateForm.groupId) {
    ElMessage.warning('请选择小组');
    return;
  }
  let startDate: string | undefined;
  let endDate: string | undefined;
  if (generateForm.periodMode === 'custom') {
    if (!generateForm.customRange || !generateForm.customRange[0] || !generateForm.customRange[1]) {
      ElMessage.warning('请选择自定义日期范围');
      return;
    }
    startDate = generateForm.customRange[0];
    endDate = generateForm.customRange[1];
  }
  // 旧版"小组报告"选项只选了小组，这里按其归属补齐项目，服务端统一按"项目 + 小组"生成
  const projectId =
    generateForm.scope === 'group'
      ? ledGroups.value.find((g) => g.groupId === generateForm.groupId)?.projectId
      : generateForm.projectId;
  generating.value = true;
  genLoadingVisible.value = true;
  startGenSteps();
  try {
    const res = await reportApi.generate({
      type: reportType.value,
      scope: generateForm.scope,
      targetUserId: generateForm.targetUserId,
      projectId,
      groupId: generateForm.scope === 'personal' ? undefined : generateForm.groupId,
      date: generateForm.periodMode === 'auto' ? generateForm.date : undefined,
      startDate,
      endDate,
      provider: generateForm.provider,
      promptId: generateForm.promptId,
      groupBy: generateForm.scope === 'project' ? generateForm.groupBy : undefined,
    });
    ElMessage.success('报告生成成功');
    generateVisible.value = false;
    genLoadingVisible.value = false;
    currentReport.value = res.data;
    detailVisible.value = true;
    loadReports();
  } finally {
    generating.value = false;
    stopGenSteps();
    genLoadingVisible.value = false;
  }
}

async function viewReport(row: Report) {
  const res = await reportApi.detail(row.id);
  currentReport.value = res.data;
  detailVisible.value = true;
}

async function handleDelete(row: Report) {
  await ElMessageBox.confirm('确定要删除该报告吗？', '提示', { type: 'warning' });
  await reportApi.remove(row.id);
  ElMessage.success('删除成功');
  loadReports();
}

async function loadReports() {
  loading.value = true;
  try {
    const res = await reportApi.list({
      type: filterType.value || undefined,
      page: page.value,
      pageSize: 20,
    });
    reports.value = res.data.list || [];
    total.value = res.data.total || 0;
  } finally {
    loading.value = false;
  }
}

onMounted(async () => {
  loadReports();
  const [projectRes, promptRes, providerRes] = await Promise.all([
    projectApi.list(),
    promptApi.list('report'),
    chatApi.providers(),
  ]);
  projects.value = projectRes.data || [];
  prompts.value = promptRes.data?.prompts || [];
  providers.qwenConfigured = providerRes.data.qwenConfigured;
  providers.deepseekConfigured = providerRes.data.deepseekConfigured;
});
</script>

<style scoped>
.generate-bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.generate-tip {
  font-size: 12px;
  color: var(--text-secondary);
  margin-left: 8px;
}

.list-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
}

.ai-warning {
  margin-top: 8px;
}

/* 移动端报告卡片 */
.mobile-report-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.report-top {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 8px;
}

.report-time {
  margin-left: auto;
  font-size: 12px;
  color: var(--text-placeholder);
}

.report-subject {
  font-size: 15px;
  font-weight: 600;
  color: var(--text-primary);
}

.report-period {
  font-size: 12px;
  color: var(--text-secondary);
  margin-top: 4px;
}

/* 详情 */
.detail-desc {
  margin-bottom: 16px;
}

/* 编辑弹窗 */
.edit-label {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-regular);
  margin-bottom: 6px;
}

.edit-preview-col {
  margin-top: 0;
}

@media (max-width: 992px) {
  .edit-preview-col {
    margin-top: 12px;
  }
}

.edit-preview {
  border: 1px solid var(--border-lighter);
  border-radius: var(--radius-base);
  padding: 12px;
  height: 420px;
  overflow-y: auto;
  background: #fafbfc;
}

.report-content {
  background: var(--bg-card);
  border: 1px solid var(--border-lighter);
  border-radius: var(--radius-lg);
  padding: 16px;
  font-size: 14px;
  line-height: 1.8;
  max-height: 60vh;
  overflow-y: auto;
  color: var(--text-primary);
}

.report-content :deep(li) {
  margin-left: 20px;
}

/* 生成对话框提示 */
.form-tip {
  width: 100%;
  margin-top: 6px;
  font-size: 12px;
  color: var(--text-secondary);
  line-height: 1.5;
}

/* 生成中的动画提示（与日志质检加载一致） */
.review-loading {
  min-height: 120px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 14px;
  padding: 10px 0;
}

.review-spin {
  font-size: 38px;
  color: var(--primary-color, #409eff);
  animation: report-rotate 1s linear infinite;
}

@keyframes report-rotate {
  to {
    transform: rotate(360deg);
  }
}

.review-loading-text {
  text-align: center;
}

.review-loading-title {
  font-size: 15px;
  font-weight: 600;
  color: var(--text-primary);
}

.review-loading-step {
  margin-top: 6px;
  font-size: 13px;
  color: var(--text-secondary);
  animation: report-step-fade 0.5s ease;
}

@keyframes report-step-fade {
  from {
    opacity: 0;
    transform: translateY(4px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}
</style>
