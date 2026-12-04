<template>
  <el-dialog
    v-model="visible"
    title="甘特图设置"
    width="640px"
    class="gantt-settings-dialog"
    :close-on-click-modal="false"
  >
    <el-form label-width="104px" label-position="left" size="small" :disabled="!editable">
      <el-divider content-position="left">显示与刻度</el-divider>

      <el-form-item label="显示甘特图">
        <el-switch v-model="draft.show" />
      </el-form-item>

      <el-form-item label="缩放粒度">
        <el-radio-group v-model="draft.zoom">
          <el-radio-button
            v-for="item in GANTT_ZOOM_OPTIONS"
            :key="item.value"
            :label="item.value"
          >
            {{ item.label }}
          </el-radio-button>
        </el-radio-group>
      </el-form-item>

      <el-form-item label="行高">
        <el-input-number
          v-model="draft.rowHeight"
          :min="16"
          :max="120"
          :step="2"
          controls-position="right"
          class="row-height-input"
        />
        <span class="field-hint">16 ~ 120 px</span>
      </el-form-item>

      <el-form-item label="显示项">
        <el-checkbox-group v-model="visibleFlags">
          <el-checkbox label="showDependencies">依赖线</el-checkbox>
          <el-checkbox label="showTodayLine">今日线</el-checkbox>
          <el-checkbox label="showWeekend">周末底色</el-checkbox>
          <el-checkbox label="showProgress">进度条</el-checkbox>
          <el-checkbox label="showMilestones">里程碑</el-checkbox>
        </el-checkbox-group>
      </el-form-item>

      <el-divider content-position="left">颜色</el-divider>

      <el-form-item label="着色依据">
        <el-select v-model="draft.barColorBy" class="bar-color-by">
          <el-option
            v-for="item in GANTT_BAR_COLOR_BY_OPTIONS"
            :key="item.value"
            :label="item.label"
            :value="item.value"
          />
        </el-select>
      </el-form-item>

      <el-form-item label="基础颜色">
        <div class="color-grid">
          <div v-for="item in GANTT_BASE_COLOR_FIELDS" :key="item.key" class="color-item">
            <el-color-picker
              :model-value="draft.barColors[item.key]"
              @change="setColor(item.key, $event)"
            />
            <span>{{ item.label }}</span>
          </div>
        </div>
      </el-form-item>

      <el-form-item v-if="draft.barColorBy === 'priority'" label="优先级颜色">
        <div class="color-grid">
          <div v-for="item in priorityColorFields" :key="item.key" class="color-item">
            <el-color-picker
              :model-value="draft.barColors[item.key]"
              @change="setColor(item.key, $event)"
            />
            <span>{{ item.label }}</span>
          </div>
        </div>
      </el-form-item>

      <el-form-item v-if="draft.barColorBy === 'progress'" label="进度颜色">
        <div class="color-grid">
          <div v-for="item in PROGRESS_BUCKETS" :key="item.key" class="color-item">
            <el-color-picker
              :model-value="draft.barColors[item.key]"
              @change="setColor(item.key, $event)"
            />
            <span>{{ item.label }}</span>
          </div>
        </div>
      </el-form-item>

      <el-form-item v-if="draft.barColorBy === 'assignee'" label="资源颜色">
        <span class="field-hint">按任务首个资源自动从内置色板取色，无需单独配置。</span>
      </el-form-item>

      <el-form-item label="任务标签">
        <el-checkbox-group v-model="draft.labelFields" class="label-fields">
          <el-checkbox
            v-for="item in GANTT_LABEL_FIELD_OPTIONS"
            :key="item.value"
            :label="item.value"
          >
            {{ item.label }}
          </el-checkbox>
        </el-checkbox-group>
      </el-form-item>

      <el-divider content-position="left">关键路径</el-divider>

      <el-form-item label="显示关键路径">
        <el-switch v-model="draft.criticalPath" />
      </el-form-item>

      <el-form-item label="关键路径颜色">
        <el-color-picker
          :model-value="draft.criticalColor"
          @change="setCriticalColor($event)"
        />
      </el-form-item>
    </el-form>

    <div class="settings-tip">
      颜色与标签保存后立即生效并写入计划设置，刷新页面后保持；非编辑用户仅可查看。仅任务条可拖拽调整日期，汇总任务日期由子任务推导。
    </div>

    <template #footer>
      <el-button @click="visible = false">{{ editable ? '取消' : '关闭' }}</el-button>
      <el-button v-if="editable" type="primary" :loading="saving" @click="submit">
        保存
      </el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import type { PlanGanttSettings } from '../../types';
import {
  DEFAULT_GANTT_SETTINGS,
  DEFAULT_PRIORITY_COLORS,
  DEFAULT_PROGRESS_COLORS,
  GANTT_BAR_COLOR_BY_OPTIONS,
  GANTT_BASE_COLOR_FIELDS,
  GANTT_LABEL_FIELD_OPTIONS,
  GANTT_ZOOM_OPTIONS,
  PRIORITY_OPTIONS,
  PROGRESS_BUCKETS,
  normalizeGanttSettings,
} from '../../utils/planGantt';

interface Props {
  modelValue: boolean;
  settings: PlanGanttSettings;
  editable?: boolean;
  saving?: boolean;
}

const props = withDefaults(defineProps<Props>(), {
  editable: false,
  saving: false,
});

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void;
  (e: 'save', settings: PlanGanttSettings): void;
}>();

const visible = computed({
  get: () => props.modelValue,
  set: (value: boolean) => emit('update:modelValue', value),
});

const draft = ref<PlanGanttSettings>(normalizeGanttSettings(null));

const priorityColorFields = PRIORITY_OPTIONS.map((item) => ({
  key: `priority-${item.value}`,
  label: item.label,
}));

/** 复选框组只绑定布尔字段，避免直接绑定整个配置对象 */
const visibleFlags = computed<string[]>({
  get: () =>
    (
      [
        'showDependencies',
        'showTodayLine',
        'showWeekend',
        'showProgress',
        'showMilestones',
      ] as const
    ).filter((key) => draft.value[key]),
  set: (keys: string[]) => {
    for (const key of [
      'showDependencies',
      'showTodayLine',
      'showWeekend',
      'showProgress',
      'showMilestones',
    ] as const) {
      draft.value[key] = keys.includes(key);
    }
  },
});

watch(
  () => [props.modelValue, props.settings] as const,
  ([open]) => {
    if (!open) return;
    const normalized = normalizeGanttSettings(props.settings);
    draft.value = {
      ...normalized,
      barColors: {
        ...DEFAULT_GANTT_SETTINGS.barColors,
        ...DEFAULT_PRIORITY_COLORS,
        ...DEFAULT_PROGRESS_COLORS,
        ...normalized.barColors,
      },
      labelFields: [...normalized.labelFields],
    };
  },
  { immediate: true }
);

function setColor(key: string, value: string | null) {
  const fallback =
    DEFAULT_GANTT_SETTINGS.barColors[key] ||
    DEFAULT_PRIORITY_COLORS[key] ||
    DEFAULT_PROGRESS_COLORS[key] ||
    '#409EFF';
  draft.value.barColors = {
    ...draft.value.barColors,
    [key]: value || fallback,
  };
}

function setCriticalColor(value: string | null) {
  draft.value.criticalColor = value || DEFAULT_GANTT_SETTINGS.criticalColor;
}

function submit() {
  if (!props.editable) return;
  const rowHeight = Math.round(Number(draft.value.rowHeight) || 0);
  if (!Number.isInteger(rowHeight) || rowHeight < 16 || rowHeight > 120) {
    ElMessage.warning('行高必须为 16~120 的整数');
    return;
  }
  if (!draft.value.labelFields.length) {
    ElMessage.info('未选择标签字段时，甘特图不显示任务标签');
  }
  emit('save', normalizeGanttSettings({ ...draft.value, rowHeight }));
}
</script>

<style scoped>
.field-hint {
  margin-left: 8px;
  font-size: 12px;
  color: var(--text-secondary);
}

.row-height-input {
  width: 120px;
}

.bar-color-by {
  width: 180px;
}

.color-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 10px 16px;
}

.color-item {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--text-regular);
}

.color-item :deep(.el-color-picker__trigger) {
  width: 26px;
  height: 26px;
  padding: 2px;
}

.label-fields {
  display: flex;
  flex-wrap: wrap;
  gap: 0 12px;
}

.settings-tip {
  margin-top: 4px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--text-secondary);
  background: var(--fill-light);
  border-radius: var(--radius-base);
  padding: 8px 10px;
}
</style>
