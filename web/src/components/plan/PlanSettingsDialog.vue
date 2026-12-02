<template>
  <el-dialog
    v-model="visible"
    title="计划设置"
    width="560px"
    class="plan-settings-dialog"
    :close-on-click-modal="false"
  >
    <el-form label-width="88px" label-position="left" size="small">
      <el-form-item label="工作日">
        <el-checkbox-group v-model="workdays" :disabled="!editable">
          <el-checkbox
            v-for="item in WEEKDAY_OPTIONS"
            :key="item.value"
            :label="item.value"
            :disabled="!editable"
          >
            {{ item.label }}
          </el-checkbox>
        </el-checkbox-group>
      </el-form-item>

      <el-form-item label="节假日">
        <div class="holiday-editor">
          <el-date-picker
            v-model="holidayInput"
            type="date"
            value-format="YYYY-MM-DD"
            placeholder="选择节假日日期"
            size="small"
            :disabled="!editable"
            class="holiday-picker"
          />
          <el-button size="small" :disabled="!editable || !holidayInput" @click="addHoliday">
            添加
          </el-button>
        </div>
        <div class="holiday-tags">
          <el-tag
            v-for="day in sortedHolidays"
            :key="day"
            size="small"
            :closable="editable"
            :disable-transitions="false"
            @close="removeHoliday(day)"
          >
            {{ day }}
          </el-tag>
          <span v-if="!holidays.length" class="holiday-empty">暂无节假日</span>
        </div>
      </el-form-item>
    </el-form>

    <div class="settings-tip">
      工作日默认周一至周五；节假日即使落在工作日也会跳过。日历保存后，自动任务将在依赖新增/修改/删除触发重排时按新日历计算日期。
    </div>

    <template #footer>
      <el-button @click="visible = false">取消</el-button>
      <el-button v-if="editable" type="primary" :loading="saving" @click="submit">保存</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import type { Plan, PlanCalendar } from '../../types';
import { WEEKDAY_OPTIONS, normalizeCalendar } from '../../utils/planSchedule';

interface Props {
  modelValue: boolean;
  plan: Plan | null;
  editable?: boolean;
  saving?: boolean;
}

const props = withDefaults(defineProps<Props>(), {
  editable: false,
  saving: false,
});

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void;
  (e: 'save', calendar: PlanCalendar): void;
}>();

const visible = computed({
  get: () => props.modelValue,
  set: (value: boolean) => emit('update:modelValue', value),
});

const workdays = ref<number[]>([1, 2, 3, 4, 5]);
const holidays = ref<string[]>([]);
const holidayInput = ref<string>('');

const sortedHolidays = computed(() => [...holidays.value].sort());

watch(
  () => [props.modelValue, props.plan?.id] as const,
  ([open]) => {
    if (!open) return;
    const calendar = normalizeCalendar(props.plan?.calendar as Record<string, unknown> | null);
    workdays.value = [...calendar.workdays];
    holidays.value = [...calendar.holidays];
    holidayInput.value = '';
  },
  { immediate: true }
);

function addHoliday() {
  const day = holidayInput.value;
  if (!day) return;
  if (holidays.value.includes(day)) {
    ElMessage.info('该节假日已存在');
    holidayInput.value = '';
    return;
  }
  holidays.value = [...holidays.value, day];
  holidayInput.value = '';
}

function removeHoliday(day: string) {
  holidays.value = holidays.value.filter((item) => item !== day);
}

function submit() {
  if (!props.editable) return;
  if (!workdays.value.length) {
    ElMessage.warning('至少选择一个工作日');
    return;
  }
  emit('save', {
    workdays: [...workdays.value].sort((a, b) => a - b),
    holidays: [...holidays.value].sort(),
  });
}
</script>

<style scoped>
.holiday-editor {
  display: flex;
  align-items: center;
  gap: 8px;
}

.holiday-picker {
  width: 180px;
}

.holiday-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 8px;
  min-height: 24px;
}

.holiday-empty {
  font-size: 12px;
  color: var(--text-placeholder);
}

.settings-tip {
  font-size: 12px;
  line-height: 1.6;
  color: var(--text-secondary);
  background: var(--fill-light);
  border-radius: var(--radius-base);
  padding: 8px 10px;
}
</style>
