<template>
  <el-drawer
    v-model="visible"
    title="计划版本"
    size="580px"
    append-to-body
    :close-on-click-modal="false"
    class="version-panel"
  >
    <div class="vp-toolbar">
      <div class="vp-summary">
        <span>共 {{ total }} 个版本</span>
        <span class="vp-current">当前 v{{ baseVersion }}</span>
      </div>
      <el-button v-if="canEdit" type="primary" size="small" @click="openSave">
        <el-icon><Plus /></el-icon>保存当前版本
      </el-button>
    </div>

    <el-alert
      v-if="!canEdit"
      type="info"
      :closable="false"
      show-icon
      class="vp-alert"
      title="只读权限：可查看版本列表与详情，不可保存、恢复或删除版本"
    />
    <el-alert
      v-else-if="!canRestore"
      type="warning"
      :closable="false"
      show-icon
      class="vp-alert"
      title="组长可保存版本；恢复与删除版本仅项目总监/管理员、项目经理可操作"
    />

    <div v-loading="loading" class="vp-list">
      <div
        v-for="item in items"
        :key="item.id"
        class="vp-item"
        :class="item.isAuto ? 'is-auto' : 'is-manual'"
      >
        <div class="vp-item-head">
          <span class="vp-version">v{{ item.versionNo }}</span>
          <span class="vp-name" :title="item.name">{{ item.name }}</span>
          <el-tag
            size="small"
            :type="item.isAuto ? 'info' : 'primary'"
            effect="plain"
            class="vp-type-tag"
          >
            {{ item.isAuto ? '自动' : '手动' }}
          </el-tag>
          <el-tag v-if="item.restoredFromVersionId" size="small" type="warning" effect="plain">
            恢复自 {{ versionLabel(item.restoredFromVersionId) }}
          </el-tag>
        </div>

        <div class="vp-meta">
          <span>任务 {{ item.taskCount }}</span>
          <span>创建人 {{ item.createdByName || '—' }}</span>
          <span>{{ formatDateTime(item.createdAt) }}</span>
        </div>

        <div v-if="item.description" class="vp-desc">{{ item.description }}</div>

        <div class="vp-actions">
          <el-button link size="small" @click="openDetail(item)">
            <el-icon><View /></el-icon>详情
          </el-button>
          <el-button
            link
            size="small"
            type="warning"
            :disabled="!canRestore || restoringId === item.id"
            :loading="restoringId === item.id"
            @click="restore(item)"
          >
            恢复
          </el-button>
          <el-tooltip :disabled="deleteTooltip(item) === ''" :content="deleteTooltip(item)">
            <span class="vp-delete-wrap">
              <el-button
                link
                size="small"
                type="danger"
                :disabled="item.isAuto || !canRestore"
                @click="remove(item)"
              >
                删除
              </el-button>
            </span>
          </el-tooltip>
        </div>
      </div>

      <div v-if="!loading && !items.length" class="vp-empty">
        <el-empty description="暂无版本快照" :image-size="80" />
      </div>
    </div>

    <div v-if="total > 0" class="vp-footer">
      <el-pagination
        v-model:current-page="page"
        v-model:page-size="pageSize"
        :total="total"
        :page-sizes="[10, 20, 50]"
        layout="total, sizes, prev, pager, next"
        small
        background
        @current-change="loadList"
        @size-change="handleSizeChange"
      />
    </div>

    <!-- 保存版本 -->
    <el-dialog
      v-model="saveVisible"
      title="保存当前版本"
      width="460px"
      append-to-body
      :close-on-click-modal="false"
      class="version-save-dialog"
    >
      <el-form label-width="72px" label-position="left" size="small">
        <el-form-item label="版本名称" required>
          <el-input
            v-model="saveName"
            maxlength="100"
            show-word-limit
            placeholder="例如：评审后基线"
          />
        </el-form-item>
        <el-form-item label="版本说明">
          <el-input
            v-model="saveDescription"
            type="textarea"
            :rows="3"
            maxlength="2000"
            show-word-limit
            placeholder="可选，记录本次快照的主要变化"
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button size="small" @click="saveVisible = false">取消</el-button>
        <el-button size="small" type="primary" :loading="saving" @click="submitSave">
          保存
        </el-button>
      </template>
    </el-dialog>

    <!-- 版本详情 -->
    <el-dialog
      v-model="detailVisible"
      title="版本详情"
      width="520px"
      append-to-body
      class="version-detail-dialog"
    >
      <div v-loading="detailLoading" class="vp-detail">
        <template v-if="detail">
          <el-descriptions :column="2" size="small" border>
            <el-descriptions-item label="版本号">
              v{{ detail.summary.versionNo }}
            </el-descriptions-item>
            <el-descriptions-item label="类型">
              {{ detail.summary.isAuto ? '自动快照' : '手动版本' }}
            </el-descriptions-item>
            <el-descriptions-item label="名称" :span="2">
              {{ detail.summary.name }}
            </el-descriptions-item>
            <el-descriptions-item label="创建人">
              {{ detail.summary.createdByName || '—' }}
            </el-descriptions-item>
            <el-descriptions-item label="创建时间">
              {{ formatDateTime(detail.summary.createdAt) }}
            </el-descriptions-item>
            <el-descriptions-item label="恢复来源" :span="2">
              {{
                detail.summary.restoredFromVersionId
                  ? versionLabel(detail.summary.restoredFromVersionId)
                  : '—'
              }}
            </el-descriptions-item>
            <el-descriptions-item label="说明" :span="2">
              {{ detail.summary.description || '—' }}
            </el-descriptions-item>
          </el-descriptions>

          <div class="vp-detail-title">快照统计</div>
          <div class="vp-stats">
            <div v-for="stat in statItems" :key="stat.key" class="vp-stat">
              <span class="vp-stat-value">{{ detail.stats[stat.key] }}</span>
              <span class="vp-stat-label">{{ stat.label }}</span>
            </div>
          </div>
          <div class="vp-detail-tip">
            快照大小约 {{ formatBytes(detail.stats.snapshotBytes) }}；恢复时将整体替换当前计划内容。
          </div>
        </template>
        <el-empty v-else-if="!detailLoading" description="版本不存在" :image-size="70" />
      </div>
      <template #footer>
        <el-button size="small" @click="detailVisible = false">关闭</el-button>
      </template>
    </el-dialog>
  </el-drawer>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { planApi } from '../../api';
import type {
  PlanVersionDetail,
  PlanVersionRestoreResult,
  PlanVersionSummary,
} from '../../types';

interface Props {
  modelValue: boolean;
  projectId: number;
  /** 当前计划的并发锁版本（保存/恢复的 baseVersion） */
  baseVersion: number;
  /** 保存权限：总监/项目经理/组长 */
  canEdit: boolean;
  /** 恢复/删除权限：总监/项目经理 */
  canRestore: boolean;
}

const props = defineProps<Props>();

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void;
  (e: 'restored', payload: PlanVersionRestoreResult): void;
  (e: 'saved', payload: PlanVersionSummary): void;
  (e: 'conflict'): void;
}>();

const visible = computed({
  get: () => props.modelValue,
  set: (value: boolean) => emit('update:modelValue', value),
});

const loading = ref(false);
const items = ref<PlanVersionSummary[]>([]);
const total = ref(0);
const page = ref(1);
const pageSize = ref(10);

const saving = ref(false);
const saveVisible = ref(false);
const saveName = ref('');
const saveDescription = ref('');

const restoringId = ref<number | null>(null);

const detailVisible = ref(false);
const detailLoading = ref(false);
const detail = ref<PlanVersionDetail | null>(null);

const statItems = [
  { key: 'tasks', label: '任务' },
  { key: 'dependencies', label: '依赖' },
  { key: 'assignees', label: '资源' },
  { key: 'deliverables', label: '交付物' },
  { key: 'links', label: '链接' },
  { key: 'columns', label: '列数' },
] as const;

/** 当前页内版本 ID → 版本号，用于展示恢复来源 */
const versionNoMap = computed(() => {
  const map = new Map<number, number>();
  for (const item of items.value) map.set(item.id, item.versionNo);
  return map;
});

function versionLabel(versionId: number) {
  const versionNo = versionNoMap.value.get(versionId);
  return versionNo ? `v${versionNo}` : `#${versionId}`;
}

function formatDateTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`;
}

function formatBytes(bytes: number) {
  if (!bytes) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

function deleteTooltip(item: PlanVersionSummary) {
  if (item.isAuto) return '自动快照由保留策略自动清理，不支持手动删除';
  if (!props.canRestore) return '无权限：仅项目总监/管理员、项目经理可删除版本';
  return '';
}

async function loadList() {
  if (!props.projectId) return;
  loading.value = true;
  try {
    const res = await planApi.listVersions(props.projectId, {
      page: page.value,
      pageSize: pageSize.value,
    });
    const data = res.data;
    items.value = data.items || [];
    total.value = data.total || 0;
    // 当前页因删除等操作变空时回退上一页
    if (!items.value.length && total.value > 0 && page.value > 1) {
      page.value -= 1;
      loading.value = false;
      await loadList();
    }
  } catch {
    items.value = [];
    total.value = 0;
  } finally {
    loading.value = false;
  }
}

function handleSizeChange() {
  page.value = 1;
  loadList();
}

function openSave() {
  saveName.value = '';
  saveDescription.value = '';
  saveVisible.value = true;
}

async function submitSave() {
  const name = saveName.value.trim();
  if (!name) {
    ElMessage.warning('版本名称不能为空');
    return;
  }
  saving.value = true;
  try {
    const res = await planApi.saveVersion(props.projectId, {
      name,
      description: saveDescription.value.trim() || null,
      baseVersion: props.baseVersion,
    });
    saveVisible.value = false;
    ElMessage.success('版本保存成功');
    emit('saved', res.data);
    // 回到列表首行（最新版本）
    page.value = 1;
    await loadList();
  } catch (error: any) {
    const status = error?.response?.status;
    if (status === 409) {
      saveVisible.value = false;
      visible.value = false;
      emit('conflict');
    } else if (status === 403) {
      ElMessage.warning('无权限保存计划版本');
    }
  } finally {
    saving.value = false;
  }
}

async function restore(item: PlanVersionSummary) {
  if (!props.canRestore) return;
  try {
    await ElMessageBox.confirm(
      `恢复到版本 v${item.versionNo}「${item.name}」将覆盖当前计划的全部任务、依赖、资源、交付物与列配置，` +
        '恢复前会自动保存当前状态为快照。是否继续？',
      '恢复计划版本',
      {
        type: 'warning',
        confirmButtonText: '恢复',
        cancelButtonText: '取消',
      }
    );
  } catch {
    return;
  }

  restoringId.value = item.id;
  try {
    const res = await planApi.restoreVersion(props.projectId, item.id, props.baseVersion);
    const message = (res as unknown as { message?: string }).message;
    ElMessage.success(message || '计划已恢复');
    visible.value = false;
    emit('restored', res.data);
  } catch (error: any) {
    const status = error?.response?.status;
    if (status === 409) {
      visible.value = false;
      emit('conflict');
    } else if (status === 403) {
      ElMessage.warning('无权限恢复计划版本');
    }
  } finally {
    restoringId.value = null;
  }
}

async function remove(item: PlanVersionSummary) {
  if (item.isAuto || !props.canRestore) return;
  try {
    await ElMessageBox.confirm(
      `确定删除版本 v${item.versionNo}「${item.name}」？删除后不可恢复。`,
      '删除版本',
      { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' }
    );
  } catch {
    return;
  }

  try {
    await planApi.deleteVersion(props.projectId, item.id);
    ElMessage.success('版本已删除');
    await loadList();
  } catch (error: any) {
    const status = error?.response?.status;
    if (status === 403) {
      ElMessage.warning('无权限删除计划版本');
    } else if (status === 400) {
      ElMessage.warning(error?.response?.data?.message || '该版本不支持删除');
    }
  }
}

async function openDetail(item: PlanVersionSummary) {
  detail.value = null;
  detailVisible.value = true;
  detailLoading.value = true;
  try {
    const res = await planApi.getVersion(props.projectId, item.id);
    detail.value = res.data;
  } catch {
    detail.value = null;
  } finally {
    detailLoading.value = false;
  }
}

watch(
  () => props.modelValue,
  (open) => {
    if (!open) return;
    page.value = 1;
    loadList();
  }
);
</script>

<style scoped>
.version-panel :deep(.el-drawer__body) {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px;
  overflow: hidden;
}

.vp-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.vp-summary {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: var(--text-secondary);
}

.vp-current {
  padding: 1px 8px;
  border-radius: 10px;
  background: var(--fill-light);
  color: var(--text-regular);
}

.vp-alert {
  flex-shrink: 0;
}

.vp-list {
  flex: 1;
  min-height: 120px;
  overflow-y: auto;
  padding-right: 4px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.vp-item {
  border: 1px solid var(--border-lighter);
  border-left-width: 3px;
  border-radius: var(--radius-base);
  padding: 10px 12px;
  background: var(--bg-card);
  transition: box-shadow 0.15s ease;
}

.vp-item:hover {
  box-shadow: var(--shadow-sm);
}

.vp-item.is-manual {
  border-left-color: var(--primary-color);
}

.vp-item.is-auto {
  border-left-color: var(--text-placeholder);
  background: var(--fill-light);
}

.vp-item-head {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.vp-version {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
  flex-shrink: 0;
}

.vp-name {
  flex: 1;
  min-width: 0;
  font-size: 13px;
  color: var(--text-regular);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.vp-type-tag {
  flex-shrink: 0;
}

.vp-meta {
  display: flex;
  align-items: center;
  gap: 14px;
  margin-top: 6px;
  font-size: 12px;
  color: var(--text-secondary);
}

.vp-desc {
  margin-top: 6px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--text-secondary);
  white-space: pre-wrap;
  word-break: break-word;
}

.vp-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 4px;
  margin-top: 6px;
}

.vp-delete-wrap {
  display: inline-flex;
}

.vp-empty {
  padding: 24px 0;
}

.vp-footer {
  flex-shrink: 0;
  display: flex;
  justify-content: flex-end;
  padding-top: 4px;
  border-top: 1px solid var(--border-lighter);
}

.vp-detail {
  min-height: 120px;
}

.vp-detail-title {
  margin: 16px 0 8px;
  font-size: 13px;
  font-weight: 600;
  color: var(--text-regular);
}

.vp-stats {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}

.vp-stat {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  padding: 10px 8px;
  border: 1px solid var(--border-lighter);
  border-radius: var(--radius-base);
  background: var(--fill-light);
}

.vp-stat-value {
  font-size: 18px;
  font-weight: 600;
  color: var(--text-primary);
}

.vp-stat-label {
  font-size: 12px;
  color: var(--text-secondary);
}

.vp-detail-tip {
  margin-top: 10px;
  font-size: 12px;
  color: var(--text-secondary);
}
</style>
