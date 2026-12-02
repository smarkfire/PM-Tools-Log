<template>
  <el-dialog
    v-model="visible"
    title="管理列"
    width="680px"
    append-to-body
    :close-on-click-modal="false"
    class="column-manager-dialog"
  >
    <div class="cm-toolbar">
      <div class="cm-scope">
        <span class="cm-label">保存范围</span>
        <el-radio-group v-model="scope" size="small">
          <el-radio-button label="plan">计划级（所有查看者）</el-radio-button>
          <el-radio-button label="user">个人级（仅自己）</el-radio-button>
        </el-radio-group>
      </div>
      <el-input
        v-model="keyword"
        size="small"
        placeholder="搜索列名称 / 标识"
        clearable
        class="cm-search"
      >
        <template #prefix>
          <el-icon><Search /></el-icon>
        </template>
      </el-input>
    </div>

    <div class="cm-body">
      <!-- 已显示 -->
      <section class="cm-section">
        <div class="cm-section-head">
          <span>已显示</span>
          <span class="cm-count">{{ filteredVisible.length }}</span>
        </div>
        <div v-if="filteredVisible.length" class="cm-list">
          <div v-for="col in filteredVisible" :key="col.columnKey" class="cm-item">
            <div class="cm-reorder">
              <el-button
                link
                size="small"
                :disabled="visibleList.indexOf(col) === 0"
                @click="moveColumn(col, -1)"
              >
                <el-icon><ArrowUp /></el-icon>
              </el-button>
              <el-button
                link
                size="small"
                :disabled="visibleList.indexOf(col) === visibleList.length - 1"
                @click="moveColumn(col, 1)"
              >
                <el-icon><ArrowDown /></el-icon>
              </el-button>
            </div>
            <el-input v-model="col.label" size="small" class="cm-name" placeholder="列标题" />
            <span class="cm-key" :title="col.columnKey">{{ col.columnKey }}</span>
            <el-input-number
              v-model="col.width"
              size="small"
              :min="40"
              :max="2000"
              :step="10"
              :controls="false"
              class="cm-width"
            />
            <el-switch
              :model-value="col.visible"
              size="small"
              @change="(v: any) => setVisible(col, Boolean(v))"
            />
            <el-button
              v-if="col.isCustom"
              link
              type="danger"
              size="small"
              title="删除自定义列"
              @click="removeCustom(col)"
            >
              <el-icon><Delete /></el-icon>
            </el-button>
            <span v-else class="cm-placeholder"></span>
          </div>
        </div>
        <div v-else class="cm-empty">暂无已显示的列</div>
      </section>

      <!-- 已隐藏 -->
      <section class="cm-section">
        <div class="cm-section-head">
          <span>已隐藏</span>
          <span class="cm-count">{{ filteredHidden.length }}</span>
        </div>
        <div v-if="filteredHidden.length" class="cm-list">
          <div v-for="col in filteredHidden" :key="col.columnKey" class="cm-item">
            <div class="cm-reorder">
              <el-button
                link
                size="small"
                :disabled="hiddenList.indexOf(col) === 0"
                @click="moveColumn(col, -1)"
              >
                <el-icon><ArrowUp /></el-icon>
              </el-button>
              <el-button
                link
                size="small"
                :disabled="hiddenList.indexOf(col) === hiddenList.length - 1"
                @click="moveColumn(col, 1)"
              >
                <el-icon><ArrowDown /></el-icon>
              </el-button>
            </div>
            <el-input v-model="col.label" size="small" class="cm-name" placeholder="列标题" />
            <span class="cm-key" :title="col.columnKey">{{ col.columnKey }}</span>
            <el-input-number
              v-model="col.width"
              size="small"
              :min="40"
              :max="2000"
              :step="10"
              :controls="false"
              class="cm-width"
            />
            <el-switch
              :model-value="col.visible"
              size="small"
              @change="(v: any) => setVisible(col, Boolean(v))"
            />
            <el-button
              v-if="col.isCustom"
              link
              type="danger"
              size="small"
              title="删除自定义列"
              @click="removeCustom(col)"
            >
              <el-icon><Delete /></el-icon>
            </el-button>
            <span v-else class="cm-placeholder"></span>
          </div>
        </div>
        <div v-else class="cm-empty">暂无已隐藏的列</div>
      </section>

      <!-- 新增自定义列 -->
      <section class="cm-add">
        <div class="cm-section-head">
          <span>新增自定义列</span>
          <span class="cm-tip">值保存在任务的自定义字段中</span>
        </div>
        <div class="cm-add-row">
          <el-input v-model="newLabel" size="small" placeholder="列名称" class="cm-name" />
          <el-select v-model="newType" size="small" class="cm-type">
            <el-option label="文本" value="text" />
            <el-option label="数字" value="number" />
            <el-option label="日期" value="date" />
            <el-option label="下拉选项" value="select" />
          </el-select>
          <el-input
            v-if="newType === 'select'"
            v-model="newOptions"
            size="small"
            placeholder="选项，用逗号分隔"
            class="cm-options"
          />
          <el-button size="small" type="primary" plain @click="addCustomColumn">新增</el-button>
        </div>
      </section>
    </div>

    <template #footer>
      <div class="cm-footer">
        <div class="cm-footer-left">
          <el-button size="small" @click="showAll">全部显示</el-button>
          <el-button size="small" @click="hideAll">全部隐藏</el-button>
        </div>
        <div>
          <el-button size="small" @click="visible = false">取消</el-button>
          <el-button size="small" type="primary" :loading="saving" @click="save">保存</el-button>
        </div>
      </div>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { planApi } from '../../api';
import type { PlanColumn } from '../../types';
import {
  DEFAULT_COLUMN_LABELS,
  cloneColumns,
  cloneDefaultColumns,
} from '../../utils/planColumns';

interface Props {
  modelValue: boolean;
  projectId: number;
  columns: PlanColumn[];
  baseVersion: number;
}

const props = defineProps<Props>();

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void;
  (e: 'saved', payload: { version: number; columns: PlanColumn[] }): void;
  (e: 'conflict'): void;
}>();

interface EditableColumn {
  columnKey: string;
  label: string;
  visible: boolean;
  width: number;
  sortOrder: number;
  isCustom: boolean;
  config: Record<string, unknown>;
}

const visible = computed({
  get: () => props.modelValue,
  set: (value: boolean) => emit('update:modelValue', value),
});

const draft = ref<EditableColumn[]>([]);
const scope = ref<'plan' | 'user'>('plan');
const keyword = ref('');
const saving = ref(false);

const newLabel = ref('');
const newType = ref<'text' | 'number' | 'date' | 'select'>('text');
const newOptions = ref('');

const visibleList = computed(() => draft.value.filter((col) => col.visible));
const hiddenList = computed(() => draft.value.filter((col) => !col.visible));
const filteredVisible = computed(() => filterByKeyword(visibleList.value));
const filteredHidden = computed(() => filterByKeyword(hiddenList.value));

function filterByKeyword(list: EditableColumn[]) {
  const kw = keyword.value.trim().toLowerCase();
  if (!kw) return list;
  return list.filter(
    (col) =>
      col.label.toLowerCase().includes(kw) || col.columnKey.toLowerCase().includes(kw)
  );
}

function toEditable(col: PlanColumn): EditableColumn {
  return {
    columnKey: col.columnKey,
    label: col.label || DEFAULT_COLUMN_LABELS[col.columnKey] || col.columnKey,
    visible: col.visible,
    width: col.width > 0 ? col.width : 120,
    sortOrder: col.sortOrder,
    isCustom: col.isCustom,
    config: { ...(col.config || {}) },
  };
}

function reset() {
  const source = props.columns.length ? cloneColumns(props.columns) : cloneDefaultColumns();
  draft.value = source
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map(toEditable);
  // 保证已显示列在前、已隐藏列在后
  normalizeOrder();
  scope.value = 'plan';
  keyword.value = '';
  newLabel.value = '';
  newType.value = 'text';
  newOptions.value = '';
}

watch(
  () => props.modelValue,
  (open) => {
    if (open) reset();
  }
);

/** 已显示在前、已隐藏在后，并同步 sortOrder */
function normalizeOrder() {
  const next = [...visibleList.value, ...hiddenList.value];
  next.forEach((col, index) => {
    col.sortOrder = index;
  });
  draft.value = next;
}

function setVisible(col: EditableColumn, value: boolean) {
  col.visible = value;
  normalizeOrder();
}

function moveColumn(col: EditableColumn, direction: -1 | 1) {
  const group = col.visible ? visibleList.value : hiddenList.value;
  const index = group.indexOf(col);
  const target = group[index + direction];
  if (!target) return;
  const currentIndex = draft.value.indexOf(col);
  const targetIndex = draft.value.indexOf(target);
  draft.value.splice(currentIndex, 1);
  draft.value.splice(targetIndex, 0, col);
  normalizeOrder();
}

function showAll() {
  draft.value.forEach((col) => {
    col.visible = true;
  });
  normalizeOrder();
}

function hideAll() {
  draft.value.forEach((col) => {
    col.visible = false;
  });
  normalizeOrder();
}

function generateColumnKey() {
  const random = Math.random().toString(36).slice(2, 10);
  return `custom_${Date.now().toString(36)}${random}`.slice(0, 50);
}

function addCustomColumn() {
  const label = newLabel.value.trim();
  if (!label) {
    ElMessage.warning('请输入自定义列名称');
    return;
  }
  if (label.length > 50) {
    ElMessage.warning('列名称不能超过 50 个字符');
    return;
  }
  const config: Record<string, unknown> = { type: newType.value };
  if (newType.value === 'select') {
    const options = newOptions.value
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
    if (!options.length) {
      ElMessage.warning('下拉选项至少填写一个');
      return;
    }
    config.options = options;
  }
  draft.value.push({
    columnKey: generateColumnKey(),
    label,
    visible: true,
    width: 140,
    sortOrder: draft.value.length,
    isCustom: true,
    config,
  });
  normalizeOrder();
  newLabel.value = '';
  newOptions.value = '';
  newType.value = 'text';
}

async function removeCustom(col: EditableColumn) {
  try {
    await ElMessageBox.confirm(
      `删除自定义列「${col.label}」后，任务中已填写的该列内容将不再显示，确定删除？`,
      '删除自定义列',
      { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' }
    );
  } catch {
    return;
  }
  draft.value = draft.value.filter((item) => item.columnKey !== col.columnKey);
  normalizeOrder();
}

async function save() {
  const columns: PlanColumn[] = draft.value.map((col, index) => ({
    columnKey: col.columnKey,
    label: col.label.trim() || null,
    visible: col.visible,
    width: Math.max(40, Math.min(2000, Math.round(col.width) || 120)),
    sortOrder: index,
    isCustom: col.isCustom,
    config: col.config,
  }));

  saving.value = true;
  try {
    const res = await planApi.saveColumns(props.projectId, {
      scope: scope.value,
      columns,
      baseVersion: props.baseVersion,
    });
    emit('saved', res.data);
    visible.value = false;
    ElMessage.success('列配置已保存');
  } catch (error: any) {
    if (error?.response?.status === 409) {
      emit('conflict');
      visible.value = false;
    } else if (error?.response?.status === 403) {
      ElMessage.warning('无权限编辑该项目计划');
    }
  } finally {
    saving.value = false;
  }
}
</script>

<style scoped>
.cm-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 12px;
}

.cm-scope {
  display: flex;
  align-items: center;
  gap: 8px;
}

.cm-label {
  font-size: 12px;
  color: var(--text-secondary);
}

.cm-search {
  width: 220px;
}

.cm-body {
  max-height: 52vh;
  overflow: auto;
  padding-right: 4px;
}

.cm-section {
  margin-bottom: 14px;
}

.cm-section-head {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 6px;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-regular);
}

.cm-count {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 20px;
  height: 18px;
  padding: 0 6px;
  border-radius: 9px;
  background: var(--fill-light);
  color: var(--text-secondary);
  font-weight: 500;
}

.cm-tip {
  font-size: 12px;
  color: var(--text-placeholder);
  font-weight: 400;
}

.cm-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.cm-item {
  display: grid;
  grid-template-columns: 44px minmax(0, 1.4fr) minmax(0, 1fr) 88px 36px 28px;
  align-items: center;
  gap: 8px;
  padding: 5px 8px;
  border: 1px solid var(--border-lighter);
  border-radius: var(--radius-base);
  background: var(--bg-card);
}

.cm-reorder {
  display: flex;
  align-items: center;
  gap: 0;
}

.cm-reorder :deep(.el-button + .el-button) {
  margin-left: 0;
}

.cm-name {
  min-width: 0;
}

.cm-key {
  font-size: 12px;
  color: var(--text-placeholder);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cm-width :deep(.el-input__inner) {
  text-align: right;
}

.cm-placeholder {
  width: 28px;
}

.cm-empty {
  padding: 12px;
  font-size: 12px;
  color: var(--text-placeholder);
  text-align: center;
  border: 1px dashed var(--border-lighter);
  border-radius: var(--radius-base);
}

.cm-add {
  border-top: 1px solid var(--border-lighter);
  padding-top: 12px;
}

.cm-add-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.cm-type {
  width: 110px;
}

.cm-options {
  flex: 1;
  min-width: 150px;
}

.cm-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.cm-footer-left {
  display: flex;
  align-items: center;
  gap: 8px;
}
</style>
