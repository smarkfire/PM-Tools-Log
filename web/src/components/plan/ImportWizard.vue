<template>
  <el-dialog
    v-model="visible"
    title="导入项目计划"
    width="1040px"
    top="5vh"
    append-to-body
    class="import-wizard"
    :close-on-click-modal="false"
    :close-on-press-escape="!applying"
    :show-close="!applying"
    @closed="resetAll"
  >
    <el-steps :active="step" finish-status="success" align-center class="iw-steps">
      <el-step title="上传文件" description="选择 .xlsx 模板文件" />
      <el-step
        title="预览校验"
        :description="preview ? `${preview.summary.valid} 条任务 · ${preview.summary.errors} 处错误` : '解析并检查数据'"
      />
      <el-step title="确认导入" description="追加或覆盖" />
    </el-steps>

    <!-- 步骤 1：上传 -->
    <div v-if="step === 0" class="iw-step">
      <el-upload
        ref="uploadRef"
        drag
        :auto-upload="false"
        :show-file-list="false"
        accept=".xlsx"
        :disabled="previewLoading"
        :on-change="handleFileChange"
        class="iw-upload"
      >
        <el-icon class="el-icon--upload"><UploadFilled /></el-icon>
        <div class="el-upload__text">将 .xlsx 文件拖到此处，或 <em>点击选择文件</em></div>
        <template #tip>
          <div class="el-upload__tip">
            仅支持 .xlsx 单文件；文件 ≤ 10MB；数据行 ≤ 5000 行；层级 ≤ 20 层
          </div>
        </template>
      </el-upload>

      <div v-if="file" class="iw-file">
        <el-icon><Document /></el-icon>
        <span class="iw-file-name" :title="file.name">{{ file.name }}</span>
        <span class="iw-file-size">{{ formatSize(file.size) }}</span>
        <el-button link size="small" :disabled="previewLoading" @click="clearFile">
          移除
        </el-button>
      </div>

      <div class="iw-tip-card">
        <div class="iw-tip-head">
          <span>首次导入？请先下载模板，按表头填写后上传</span>
          <el-button size="small" :loading="templateLoading" @click="downloadTemplate">
            <el-icon><Download /></el-icon>下载导入模板
          </el-button>
        </div>
        <ul class="iw-tip-list">
          <li>必填列：任务名称；层级 / WBS 用于确定父级，二者同时存在时以层级为准。</li>
          <li>类型支持「任务 / 摘要 / 里程碑」，留空时为任务；有子任务的行自动视为摘要。</li>
          <li>前置任务填写 WBS 编号，可带类型与延隔，如 <code>1.1FS+2</code>，多个用分号分隔。</li>
          <li>资源填写项目成员姓名或用户名，可带比例，如 <code>张三(100%);李四(50%)</code>。</li>
          <li>交付物多个用分号分隔；存在校验错误时无法继续导入。</li>
        </ul>
      </div>
    </div>

    <!-- 步骤 2：预览 -->
    <div v-else-if="step === 1" class="iw-step">
      <div class="iw-stats">
        <div class="iw-stat">
          <span class="iw-stat-label">导入任务</span>
          <span class="iw-stat-value">{{ preview?.summary.valid ?? 0 }}</span>
        </div>
        <div class="iw-stat">
          <span class="iw-stat-label">新增</span>
          <span class="iw-stat-value is-success">{{ preview?.diff.willCreate ?? 0 }}</span>
        </div>
        <div class="iw-stat">
          <span class="iw-stat-label">现有任务</span>
          <span class="iw-stat-value">{{ preview?.diff.existingTasks ?? 0 }}</span>
        </div>
        <div class="iw-stat">
          <span class="iw-stat-label">校验错误</span>
          <span class="iw-stat-value" :class="{ 'is-danger': (preview?.summary.errors ?? 0) > 0 }">
            {{ preview?.summary.errors ?? 0 }}
          </span>
        </div>
        <div class="iw-stat">
          <span class="iw-stat-label">读取行数</span>
          <span class="iw-stat-value">{{ preview?.summary.rowsRead ?? 0 }}</span>
        </div>
      </div>

      <el-alert
        v-if="preview && preview.errors.length"
        type="error"
        :closable="false"
        show-icon
        class="iw-alert"
      >
        <template #title>
          检测到 {{ preview.errors.length }} 处校验错误，请修正 Excel 后重新上传，错误未解决前无法继续。
        </template>
      </el-alert>
      <el-alert
        v-else
        type="success"
        :closable="false"
        show-icon
        class="iw-alert"
        title="校验通过，可继续确认导入方式。"
      />

      <div class="iw-section-title">任务树预览</div>
      <el-table
        ref="previewTableRef"
        :data="treeRows"
        row-key="tempId"
        size="small"
        border
        stripe
        default-expand-all
        max-height="320"
        :tree-props="{ children: 'children' }"
        :row-class-name="rowClassName"
        class="iw-table"
      >
        <el-table-column prop="wbsCode" label="WBS" width="82" />
        <el-table-column prop="name" label="任务名称" min-width="220" show-overflow-tooltip />
        <el-table-column label="类型" width="76" align="center">
          <template #default="{ row }">
            <el-tag size="small" effect="plain" :type="typeTag(row.taskType)">
              {{ typeLabel(row.taskType) }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="startDate" label="开始" width="100" />
        <el-table-column prop="endDate" label="结束" width="100" />
        <el-table-column prop="durationDays" label="工期" width="62" align="center" />
        <el-table-column label="前置任务" min-width="120" show-overflow-tooltip>
          <template #default="{ row }">
            {{ predecessorText(row.dependencies) || '—' }}
          </template>
        </el-table-column>
        <el-table-column label="资源" min-width="120" show-overflow-tooltip>
          <template #default="{ row }">{{ assigneeText(row.assignees) || '—' }}</template>
        </el-table-column>
        <el-table-column label="交付物" min-width="110" show-overflow-tooltip>
          <template #default="{ row }">
            {{ deliverableText(row.deliverables) || '—' }}
          </template>
        </el-table-column>
      </el-table>

      <template v-if="preview && preview.errors.length">
        <div class="iw-section-title">错误清单（点击行可定位）</div>
        <el-table
          :data="preview.errors"
          size="small"
          border
          max-height="200"
          class="iw-table iw-error-table"
          @row-click="locateError"
        >
          <el-table-column prop="row" label="行号" width="76" align="center" />
          <el-table-column prop="field" label="字段" width="120" />
          <el-table-column prop="message" label="原因" min-width="320" />
          <el-table-column label="操作" width="86" align="center">
            <template #default="{ row }">
              <el-button link size="small" type="primary" @click.stop="locateError(row)">
                定位
              </el-button>
            </template>
          </el-table-column>
        </el-table>
      </template>
    </div>

    <!-- 步骤 3：确认 -->
    <div v-else class="iw-step">
      <el-alert type="info" :closable="false" show-icon class="iw-alert">
        <template #title>
          本次将导入 {{ preview?.diff.willCreate ?? 0 }} 条任务；预览有效期至
          {{ expireText }}，过期或服务重启后需重新上传。
        </template>
      </el-alert>

      <div class="iw-section-title">导入方式</div>
      <el-radio-group v-model="mode" class="iw-mode">
        <el-radio value="append" border class="iw-mode-item">
          <div class="iw-mode-title">追加导入</div>
          <div class="iw-mode-desc">
            保留现有 {{ preview?.diff.existingTasks ?? 0 }} 条任务，导入任务追加为新的根级任务
          </div>
        </el-radio>
        <el-radio value="overwrite" border class="iw-mode-item">
          <div class="iw-mode-title">覆盖导入</div>
          <div class="iw-mode-desc">
            删除现有 {{ preview?.diff.existingTasks ?? 0 }} 条任务后导入，不可恢复
          </div>
        </el-radio>
      </el-radio-group>

      <el-checkbox v-if="mode === 'overwrite'" v-model="overwriteConfirmed" class="iw-overwrite">
        我已知晓覆盖导入将删除现有 {{ preview?.diff.existingTasks ?? 0 }} 条任务且不可恢复
      </el-checkbox>

      <div class="iw-summary">
        <div class="iw-summary-row">
          <span>新增任务</span>
          <span class="iw-summary-value">{{ preview?.diff.willCreate ?? 0 }} 条</span>
        </div>
        <div class="iw-summary-row">
          <span>删除任务</span>
          <span class="iw-summary-value">{{ willDelete }} 条</span>
        </div>
        <div class="iw-summary-row">
          <span>预计层级深度</span>
          <span class="iw-summary-value">{{ preview?.summary.maxDepth ?? 0 }} 层</span>
        </div>
        <div class="iw-summary-row">
          <span>导入后版本</span>
          <span class="iw-summary-value">v{{ baseVersion }} → v{{ baseVersion + 1 }}</span>
        </div>
      </div>
    </div>

    <template #footer>
      <el-button :disabled="applying" @click="visible = false">取消</el-button>
      <template v-if="step === 0">
        <el-button
          type="primary"
          :loading="previewLoading"
          :disabled="!file"
          @click="runPreview"
        >
          下一步：预览
        </el-button>
      </template>
      <template v-else-if="step === 1">
        <el-button :disabled="previewLoading" @click="step = 0">上一步</el-button>
        <el-button
          type="primary"
          :disabled="!preview || preview.errors.length > 0"
          @click="step = 2"
        >
          下一步：确认
        </el-button>
      </template>
      <template v-else>
        <el-button :disabled="applying" @click="step = 1">上一步</el-button>
        <el-button
          type="primary"
          :loading="applying"
          :disabled="mode === 'overwrite' && !overwriteConfirmed"
          @click="submitImport"
        >
          开始导入
        </el-button>
      </template>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import type { TableInstance, UploadFile, UploadInstance } from 'element-plus';
import { planApi } from '../../api';
import type {
  ParsedImportAssignee,
  ParsedImportDeliverable,
  ParsedImportDependency,
  ParsedImportTask,
  PlanImportApplyResult,
  PlanImportErrorItem,
  PlanImportMode,
  PlanImportPreview,
} from '../../types';

interface Props {
  modelValue: boolean;
  projectId: number;
  /** 打开向导时的计划版本，提交时作为 baseVersion */
  baseVersion: number;
}

/** 任务树节点（children 供 el-table 树形展示） */
interface ImportTreeRow extends ParsedImportTask {
  children?: ImportTreeRow[];
}

const props = defineProps<Props>();

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void;
  (e: 'imported', result: PlanImportApplyResult): void;
  (e: 'conflict'): void;
}>();

const MAX_FILE_SIZE = 10 * 1024 * 1024;

const visible = computed({
  get: () => props.modelValue,
  set: (value: boolean) => emit('update:modelValue', value),
});

const step = ref(0);
const file = ref<File | null>(null);
const preview = ref<PlanImportPreview | null>(null);
const treeRows = ref<ImportTreeRow[]>([]);
const mode = ref<PlanImportMode>('append');
const overwriteConfirmed = ref(false);
const previewLoading = ref(false);
const applying = ref(false);
const templateLoading = ref(false);
const flashRow = ref<number | null>(null);

const uploadRef = ref<UploadInstance>();
const previewTableRef = ref<TableInstance>();

const expireText = computed(() => {
  if (!preview.value) return '—';
  const date = new Date(preview.value.expiresAt);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleTimeString('zh-CN', { hour12: false });
});

const willDelete = computed(() =>
  mode.value === 'overwrite' ? preview.value?.diff.existingTasks ?? 0 : 0
);

const errorRowSet = computed(
  () => new Set((preview.value?.errors || []).map((item) => item.row))
);

watch(
  () => props.modelValue,
  (open) => {
    if (open) resetAll();
  }
);

function resetAll() {
  step.value = 0;
  file.value = null;
  preview.value = null;
  treeRows.value = [];
  mode.value = 'append';
  overwriteConfirmed.value = false;
  previewLoading.value = false;
  applying.value = false;
  flashRow.value = null;
  uploadRef.value?.clearFiles();
}

function clearFile() {
  file.value = null;
  uploadRef.value?.clearFiles();
}

function formatSize(size: number): string {
  if (size >= 1024 * 1024) return `${(size / 1024 / 1024).toFixed(2)} MB`;
  if (size >= 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${size} B`;
}

function handleFileChange(uploadFile: UploadFile) {
  const raw = uploadFile.raw;
  if (!raw) return;
  const ext = raw.name.split('.').pop()?.toLowerCase();
  if (ext !== 'xlsx') {
    ElMessage.error('仅支持 .xlsx 文件');
    clearFile();
    return;
  }
  if (raw.size > MAX_FILE_SIZE) {
    ElMessage.error('文件超过 10MB 上限');
    clearFile();
    return;
  }
  file.value = raw;
}

function buildPreviewTree(tasks: ParsedImportTask[]): ImportTreeRow[] {
  const map = new Map<string, ImportTreeRow>();
  const roots: ImportTreeRow[] = [];
  for (const task of tasks) map.set(task.tempId, { ...task });
  for (const task of tasks) {
    const node = map.get(task.tempId);
    if (!node) continue;
    const parent = task.parentTempId ? map.get(task.parentTempId) : undefined;
    if (parent) (parent.children ||= []).push(node);
    else roots.push(node);
  }
  return roots;
}

function flattenTree(rows: ImportTreeRow[]): ImportTreeRow[] {
  const result: ImportTreeRow[] = [];
  const walk = (list: ImportTreeRow[]) => {
    for (const row of list) {
      result.push(row);
      if (row.children?.length) walk(row.children);
    }
  };
  walk(rows);
  return result;
}

function typeLabel(taskType: string): string {
  if (taskType === 'summary') return '摘要';
  if (taskType === 'milestone') return '里程碑';
  return '任务';
}

function typeTag(taskType: string): 'primary' | 'warning' | 'success' {
  if (taskType === 'summary') return 'success';
  if (taskType === 'milestone') return 'warning';
  return 'primary';
}

function predecessorText(dependencies: ParsedImportDependency[]): string {
  return (dependencies || [])
    .map((dep) => `${dep.wbsCode}${dep.depType}${dep.lagDays ? `+${dep.lagDays}` : ''}`)
    .join('；');
}

function assigneeText(assignees: ParsedImportAssignee[]): string {
  return (assignees || [])
    .map((item) => `${item.displayName || item.username}(${item.allocationPct}%)`)
    .join('；');
}

function deliverableText(deliverables: ParsedImportDeliverable[]): string {
  return (deliverables || []).map((item) => item.name).join('；');
}

function rowClassName({ row }: { row: ImportTreeRow }): string {
  if (flashRow.value === row.row) return 'iw-row-flash';
  return errorRowSet.value.has(row.row) ? 'iw-row-error' : '';
}

function locateError(error: PlanImportErrorItem) {
  flashRow.value = error.row;
  const flat = flattenTree(treeRows.value);
  const index = flat.findIndex((row) => row.row === error.row);
  if (index < 0) {
    ElMessage.warning(`第 ${error.row} 行未生成任务行，请核对原文件该行`);
  } else {
    previewTableRef.value?.setCurrentRow(flat[index]);
    previewTableRef.value?.scrollTo({ top: Math.max(0, index * 36 - 80) });
  }
  window.setTimeout(() => {
    if (flashRow.value === error.row) flashRow.value = null;
  }, 2000);
}

async function downloadTemplate() {
  if (templateLoading.value) return;
  templateLoading.value = true;
  try {
    const fileName = await planApi.downloadImportTemplate(props.projectId);
    ElMessage.success(`模板已下载：${fileName}`);
  } catch (error: any) {
    ElMessage.error(error?.message || '模板下载失败，请稍后重试');
  } finally {
    templateLoading.value = false;
  }
}

async function runPreview() {
  if (!file.value || previewLoading.value) return;
  previewLoading.value = true;
  try {
    const res = await planApi.previewImport(props.projectId, file.value, 'append');
    preview.value = res.data;
    treeRows.value = buildPreviewTree(preview.value.tasks || []);
    mode.value = 'append';
    overwriteConfirmed.value = false;
    step.value = 1;
  } catch {
    // 错误消息由请求拦截器统一提示（非法文件 / 超限 / 无权限）
  } finally {
    previewLoading.value = false;
  }
}

async function submitImport() {
  if (!preview.value || applying.value) return;
  if (mode.value === 'overwrite' && !overwriteConfirmed.value) {
    ElMessage.warning('请先勾选覆盖导入的二次确认');
    return;
  }
  applying.value = true;
  try {
    const res = await planApi.applyImport(props.projectId, {
      file: file.value ?? undefined,
      previewToken: preview.value.previewToken,
      mode: mode.value,
      confirm: mode.value === 'overwrite',
      baseVersion: props.baseVersion,
    });
    const result = res.data;
    const deleted = result.deleted ? `，删除 ${result.deleted} 条` : '';
    ElMessage.success(`导入成功：新增 ${result.created} 条任务${deleted}`);
    emit('imported', result);
    visible.value = false;
  } catch (error: any) {
    const status = error?.response?.status;
    const message = String(error?.response?.data?.message || '');
    if (
      status === 410 ||
      (message.includes('预览') &&
        (message.includes('过期') || message.includes('不存在') || message.includes('重新上传')))
    ) {
      ElMessage.warning('预览已过期或服务已重启，请重新上传文件并预览');
      resetAll();
      return;
    }
    if (status === 409) {
      emit('conflict');
      visible.value = false;
      return;
    }
    // 其他错误由请求拦截器统一提示
  } finally {
    applying.value = false;
  }
}
</script>

<style scoped>
.iw-steps {
  margin-bottom: 20px;
}

.iw-step {
  min-height: 380px;
}

.iw-upload :deep(.el-upload-dragger) {
  padding: 28px 16px;
}

.iw-file {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 12px;
  padding: 8px 12px;
  background: var(--bg-card);
  border: 1px solid var(--border-lighter);
  border-radius: var(--radius-base);
  font-size: 13px;
  color: var(--text-regular);
}

.iw-file-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-primary);
}

.iw-file-size {
  color: var(--text-secondary);
  font-size: 12px;
}

.iw-tip-card {
  margin-top: 16px;
  padding: 12px 14px;
  background: var(--fill-light);
  border: 1px solid var(--border-lighter);
  border-radius: var(--radius-lg);
}

.iw-tip-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  font-size: 13px;
  font-weight: 500;
  color: var(--text-primary);
}

.iw-tip-list {
  margin: 10px 0 0;
  padding-left: 18px;
  font-size: 12px;
  line-height: 1.8;
  color: var(--text-secondary);
}

.iw-tip-list code {
  padding: 0 4px;
  background: var(--bg-card);
  border: 1px solid var(--border-lighter);
  border-radius: var(--radius-sm);
  font-size: 12px;
}

.iw-stats {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 10px;
  margin-bottom: 12px;
}

.iw-stat {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 10px 12px;
  background: var(--bg-card);
  border: 1px solid var(--border-lighter);
  border-radius: var(--radius-base);
}

.iw-stat-label {
  font-size: 12px;
  color: var(--text-secondary);
}

.iw-stat-value {
  font-size: 20px;
  font-weight: 600;
  color: var(--text-primary);
}

.iw-stat-value.is-success {
  color: var(--success-color);
}

.iw-stat-value.is-danger {
  color: var(--danger-color);
}

.iw-alert {
  margin-bottom: 12px;
}

.iw-section-title {
  margin: 14px 0 8px;
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
}

.iw-table {
  width: 100%;
}

.iw-table :deep(.iw-row-error > td) {
  background: #fef0f0 !important;
}

.iw-table :deep(.iw-row-flash > td) {
  background: #fff7e6 !important;
  transition: background 0.3s;
}

.iw-error-table :deep(.el-table__row) {
  cursor: pointer;
}

.iw-mode {
  display: flex;
  gap: 12px;
}

.iw-mode :deep(.el-radio) {
  height: auto;
  margin-right: 0;
  padding: 12px 16px;
  align-items: flex-start;
  flex: 1;
}

.iw-mode :deep(.el-radio__label) {
  padding-left: 8px;
  line-height: 1.5;
}

.iw-mode-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
}

.iw-mode-desc {
  margin-top: 4px;
  font-size: 12px;
  color: var(--text-secondary);
}

.iw-overwrite {
  display: block;
  margin-top: 14px;
  padding: 10px 12px;
  background: #fdf6ec;
  border: 1px solid #faecd8;
  border-radius: var(--radius-base);
}

.iw-overwrite :deep(.el-checkbox__label) {
  color: var(--warning-color);
  font-size: 13px;
}

.iw-summary {
  margin-top: 16px;
  border: 1px solid var(--border-lighter);
  border-radius: var(--radius-lg);
  overflow: hidden;
}

.iw-summary-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 14px;
  font-size: 13px;
  color: var(--text-regular);
}

.iw-summary-row + .iw-summary-row {
  border-top: 1px solid var(--border-lighter);
}

.iw-summary-value {
  font-weight: 600;
  color: var(--text-primary);
}
</style>
