<template>
  <div class="task-panel">
    <div class="panel-header">
      <span class="panel-title">任务详情</span>
      <div class="panel-header-right">
        <el-tag v-if="task" size="small" type="info" effect="plain">WBS {{ task.wbsCode }}</el-tag>
        <el-tag v-if="!editable" size="small" type="warning" effect="plain">只读</el-tag>
      </div>
    </div>

    <el-empty v-if="!task" description="请在左侧选择任务" :image-size="70" />

    <el-tabs v-else v-model="activeTab" class="panel-tabs">
      <!-- 任务 -->
      <el-tab-pane label="任务" name="task">
        <el-form label-position="top" size="small" class="task-form">
          <el-form-item label="任务名称" required>
            <el-input
              v-model="form.name"
              :disabled="!editable"
              maxlength="500"
              show-word-limit
              placeholder="请输入任务名称"
            />
          </el-form-item>

          <div class="form-grid">
            <el-form-item label="任务类型">
              <el-select v-model="form.taskType" :disabled="!editable" class="w-full">
                <el-option label="任务" value="task" />
                <el-option label="汇总任务" value="summary" />
                <el-option label="里程碑" value="milestone" />
              </el-select>
            </el-form-item>
            <el-form-item label="里程碑">
              <el-switch v-model="milestoneSwitch" :disabled="!editable" />
            </el-form-item>
          </div>

          <div class="form-grid">
            <el-form-item label="开始日期">
              <el-date-picker
                v-model="form.startDate"
                type="date"
                value-format="YYYY-MM-DD"
                :disabled="!editable"
                placeholder="开始日期"
                class="w-full"
              />
            </el-form-item>
            <el-form-item label="完成日期">
              <el-date-picker
                v-model="form.endDate"
                type="date"
                value-format="YYYY-MM-DD"
                :disabled="!editable"
                placeholder="完成日期"
                class="w-full"
              />
            </el-form-item>
          </div>

          <div class="form-grid">
            <el-form-item label="工期（天）">
              <el-input-number
                v-model="form.durationDays"
                :min="0"
                :precision="1"
                :disabled="!editable || milestoneSwitch"
                class="w-full"
              />
            </el-form-item>
            <el-form-item label="进度（%）">
              <el-input-number
                v-model="form.progress"
                :min="0"
                :max="100"
                :precision="0"
                :disabled="!editable"
                class="w-full"
              />
            </el-form-item>
          </div>

          <div class="form-grid">
            <el-form-item label="优先级">
              <el-select v-model="form.priority" :disabled="!editable" class="w-full">
                <el-option label="最高" value="highest" />
                <el-option label="高" value="high" />
                <el-option label="普通" value="normal" />
                <el-option label="低" value="low" />
                <el-option label="最低" value="lowest" />
                <el-option label="无" value="none" />
              </el-select>
            </el-form-item>
            <el-form-item label="排期模式">
              <el-select v-model="form.scheduleMode" :disabled="!editable" class="w-full">
                <el-option label="自动" value="auto" />
                <el-option label="手动" value="manual" />
              </el-select>
            </el-form-item>
          </div>

          <el-form-item label="备注">
            <el-input
              v-model="form.notes"
              type="textarea"
              :rows="3"
              :disabled="!editable"
              placeholder="纯文本备注，支持换行"
            />
          </el-form-item>

          <div v-if="editable" class="task-actions">
            <el-button size="small" :disabled="!dirty" @click="syncForm">取消修改</el-button>
            <el-button
              size="small"
              type="primary"
              :disabled="!dirty"
              :loading="submitting"
              @click="save"
            >
              保存
            </el-button>
          </div>
        </el-form>

        <el-alert
          v-if="showManualWarning"
          type="warning"
          :closable="false"
          show-icon
          class="dep-warning"
        >
          <template #title>手动排期任务存在依赖冲突（日期不会被自动改写）</template>
          <div v-for="(warning, index) in taskWarnings" :key="index" class="warning-line">
            {{ warning.message }}
          </div>
        </el-alert>

        <div class="section-head">
          <div class="section-label">交付物（{{ task.deliverables.length }}）</div>
          <el-button
            v-if="editable"
            link
            type="primary"
            size="small"
            @click="openDeliverableDialog()"
          >
            <el-icon><Plus /></el-icon>添加
          </el-button>
        </div>
        <div v-if="task.deliverables.length" class="deliverable-list">
          <div v-for="d in task.deliverables" :key="d.id" class="deliverable-item">
            <div class="deliverable-main">
              <div class="deliverable-name">{{ d.name }}</div>
              <div v-if="d.description" class="deliverable-desc" :title="d.description">
                {{ d.description }}
              </div>
            </div>
            <div v-if="editable" class="item-actions">
              <el-button link type="primary" size="small" @click="openDeliverableDialog(d)">
                编辑
              </el-button>
              <el-button link type="danger" size="small" @click="removeDeliverable(d)">
                删除
              </el-button>
            </div>
          </div>
        </div>
        <div v-else class="empty-tip">暂无交付物</div>
      </el-tab-pane>

      <!-- 依赖 -->
      <el-tab-pane label="依赖" name="dependencies">
        <el-alert
          v-if="showManualWarning"
          type="warning"
          :closable="false"
          show-icon
          class="dep-warning"
        >
          <template #title>该手动任务存在依赖冲突</template>
          <div v-for="(warning, index) in taskWarnings" :key="index" class="warning-line">
            {{ warning.message }}
          </div>
        </el-alert>

        <div class="dep-section">
          <div class="dep-section-head">
            <span class="dep-section-title">前置任务（{{ predecessorRows.length }}）</span>
            <el-button
              v-if="editable"
              link
              type="primary"
              size="small"
              @click="openDependencyEditor('predecessor')"
            >
              管理
            </el-button>
          </div>
          <div v-if="predecessorRows.length" class="dep-list">
            <div v-for="row in predecessorRows" :key="row.dep.id" class="dep-item">
              <div class="dep-main">
                <span class="dep-wbs">{{ row.linked?.wbsCode || '—' }}</span>
                <span class="dep-name" :title="row.linked?.name || ''">
                  {{ row.linked?.name || `任务 #${row.dep.predecessorId}` }}
                </span>
              </div>
              <div v-if="editable" class="dep-controls">
                <el-select
                  :model-value="row.dep.depType"
                  size="small"
                  class="dep-type"
                  @change="(value: string) => updateDependencyType(row.dep, value)"
                >
                  <el-option
                    v-for="item in DEP_TYPE_OPTIONS"
                    :key="item.value"
                    :label="item.label"
                    :value="item.value"
                  />
                </el-select>
                <el-input-number
                  :model-value="row.dep.lagDays"
                  size="small"
                  class="dep-lag"
                  :min="-365"
                  :max="365"
                  :precision="0"
                  :controls="false"
                  @change="(value: number | null | undefined) => updateDependencyLag(row.dep, value)"
                />
                <el-button link type="danger" size="small" @click="removeDependency(row)">
                  删除
                </el-button>
              </div>
              <div v-else class="dep-readonly">
                {{ depTypeLabel(row.dep.depType) }} {{ formatLag(row.dep.lagDays) }} 天
              </div>
            </div>
          </div>
          <div v-else class="empty-tip">暂无前置任务</div>
        </div>

        <div class="dep-section">
          <div class="dep-section-head">
            <span class="dep-section-title">后置任务（{{ successorRows.length }}）</span>
            <el-button
              v-if="editable"
              link
              type="primary"
              size="small"
              @click="openDependencyEditor('successor')"
            >
              管理
            </el-button>
          </div>
          <div v-if="successorRows.length" class="dep-list">
            <div v-for="row in successorRows" :key="row.dep.id" class="dep-item">
              <div class="dep-main">
                <span class="dep-wbs">{{ row.linked?.wbsCode || '—' }}</span>
                <span class="dep-name" :title="row.linked?.name || ''">
                  {{ row.linked?.name || `任务 #${row.dep.successorId}` }}
                </span>
              </div>
              <div v-if="editable" class="dep-controls">
                <el-select
                  :model-value="row.dep.depType"
                  size="small"
                  class="dep-type"
                  @change="(value: string) => updateDependencyType(row.dep, value)"
                >
                  <el-option
                    v-for="item in DEP_TYPE_OPTIONS"
                    :key="item.value"
                    :label="item.label"
                    :value="item.value"
                  />
                </el-select>
                <el-input-number
                  :model-value="row.dep.lagDays"
                  size="small"
                  class="dep-lag"
                  :min="-365"
                  :max="365"
                  :precision="0"
                  :controls="false"
                  @change="(value: number | null | undefined) => updateDependencyLag(row.dep, value)"
                />
                <el-button link type="danger" size="small" @click="removeDependency(row)">
                  删除
                </el-button>
              </div>
              <div v-else class="dep-readonly">
                {{ depTypeLabel(row.dep.depType) }} {{ formatLag(row.dep.lagDays) }} 天
              </div>
            </div>
          </div>
          <div v-else class="empty-tip">暂无后置任务</div>
        </div>
      </el-tab-pane>

      <!-- 分配资源 -->
      <el-tab-pane label="分配资源" name="assignees">
        <div class="dep-section-head">
          <span class="dep-section-title">已分配（{{ task.assignees.length }}）</span>
          <el-button v-if="editable" link type="primary" size="small" @click="openAssigneeDialog()">
            <el-icon><Plus /></el-icon>添加资源
          </el-button>
        </div>
        <div v-if="task.assignees.length" class="resource-list">
          <div v-for="a in task.assignees" :key="a.id" class="resource-item item-card">
            <span class="resource-avatar">{{ (a.displayName || a.username).slice(0, 1) }}</span>
            <div class="resource-info">
              <div class="resource-name">
                {{ a.displayName || a.username }}
                <span class="resource-username">@{{ a.username }}</span>
              </div>
              <div class="resource-sub">
                投入 {{ a.allocationPct }}%
                <span v-if="a.plannedHours !== null"> · 计划 {{ a.plannedHours }} 小时</span>
                <span v-if="a.role"> · {{ a.role }}</span>
              </div>
            </div>
            <div v-if="editable" class="item-actions">
              <el-button link type="primary" size="small" @click="openAssigneeDialog(a)">
                编辑
              </el-button>
              <el-button link type="danger" size="small" @click="removeAssignee(a)">
                移除
              </el-button>
            </div>
          </div>
        </div>
        <el-empty v-else description="暂未分配资源" :image-size="60" />
      </el-tab-pane>

      <!-- 链接 -->
      <el-tab-pane label="链接" name="links">
        <div class="dep-section-head">
          <span class="dep-section-title">链接（{{ task.links.length }}）</span>
          <el-button v-if="editable" link type="primary" size="small" @click="openLinkDialog()">
            <el-icon><Plus /></el-icon>添加链接
          </el-button>
        </div>
        <div v-if="task.links.length" class="link-list">
          <div v-for="link in task.links" :key="link.id" class="link-item">
            <el-icon><Link /></el-icon>
            <a
              class="link-title"
              :href="safeUrl(link.url)"
              target="_blank"
              rel="noopener noreferrer"
              :title="link.url"
            >
              {{ link.title || link.url }}
            </a>
            <el-tag size="small" effect="plain" type="info" class="link-type">
              {{ linkTypeLabel(link.linkType) }}
            </el-tag>
            <div v-if="editable" class="item-actions">
              <el-button link type="primary" size="small" @click="openLinkDialog(link)">
                编辑
              </el-button>
              <el-button link type="danger" size="small" @click="removeLink(link)">
                删除
              </el-button>
            </div>
          </div>
        </div>
        <el-empty v-else description="暂无链接" :image-size="60" />
      </el-tab-pane>
    </el-tabs>

    <!-- 资源分配弹窗 -->
    <el-dialog
      v-model="assigneeDialogVisible"
      :title="assigneeEditing ? '编辑资源分配' : '分配资源'"
      width="440px"
      :close-on-click-modal="false"
    >
      <el-form label-width="84px" size="small" class="dialog-form">
        <el-form-item label="项目成员" required>
          <el-select
            v-if="!assigneeEditing"
            v-model="assigneeForm.userId"
            class="w-full"
            filterable
            placeholder="搜索姓名或用户名"
          >
            <el-option-group
              v-for="group in memberGroups"
              :key="group.label"
              :label="group.label"
            >
              <el-option
                v-for="option in group.options"
                :key="option.userId"
                :label="option.label"
                :value="option.userId"
              />
            </el-option-group>
          </el-select>
          <el-input
            v-else
            :model-value="assigneeEditing?.displayName || assigneeEditing?.username || ''"
            disabled
          />
        </el-form-item>
        <el-form-item label="投入比例">
          <div class="field-with-suffix">
            <el-input-number
              v-model="assigneeForm.allocationPct"
              :min="0"
              :max="100"
              :precision="0"
              :controls="false"
              class="w-full"
            />
            <span class="field-suffix">%</span>
          </div>
        </el-form-item>
        <el-form-item label="计划工时">
          <div class="field-with-suffix">
            <el-input-number
              v-model="assigneeForm.plannedHours"
              :min="0"
              :precision="1"
              :controls="false"
              class="w-full"
              placeholder="可选"
            />
            <span class="field-suffix">小时</span>
          </div>
        </el-form-item>
        <el-form-item label="任务角色">
          <el-input
            v-model="assigneeForm.role"
            maxlength="50"
            placeholder="如：负责人 / 参与人（可选）"
          />
        </el-form-item>
      </el-form>
      <div v-if="!assigneeEditing && !memberGroups.length" class="dialog-tip">
        暂无可分配的项目成员
      </div>
      <template #footer>
        <el-button @click="assigneeDialogVisible = false">取消</el-button>
        <el-button type="primary" @click="submitAssignee">保存</el-button>
      </template>
    </el-dialog>

    <!-- 交付物弹窗 -->
    <el-dialog
      v-model="deliverableDialogVisible"
      :title="deliverableEditing ? '编辑交付物' : '添加交付物'"
      width="440px"
      :close-on-click-modal="false"
    >
      <el-form label-width="72px" size="small" class="dialog-form">
        <el-form-item label="名称" required>
          <el-input v-model="deliverableForm.name" maxlength="200" placeholder="交付物名称" />
        </el-form-item>
        <el-form-item label="说明">
          <el-input
            v-model="deliverableForm.description"
            type="textarea"
            :rows="3"
            placeholder="交付物说明（可选）"
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="deliverableDialogVisible = false">取消</el-button>
        <el-button type="primary" @click="submitDeliverable">保存</el-button>
      </template>
    </el-dialog>

    <!-- 链接弹窗 -->
    <el-dialog
      v-model="linkDialogVisible"
      :title="linkEditing ? '编辑链接' : '添加链接'"
      width="480px"
      :close-on-click-modal="false"
    >
      <el-form label-width="72px" size="small" class="dialog-form">
        <el-form-item label="标题" required>
          <el-input v-model="linkForm.title" maxlength="200" placeholder="链接标题" />
        </el-form-item>
        <el-form-item label="地址" required>
          <el-input v-model="linkForm.url" placeholder="https://example.com" />
        </el-form-item>
        <el-form-item label="类型">
          <el-select v-model="linkForm.linkType" class="w-full">
            <el-option
              v-for="item in LINK_TYPE_OPTIONS"
              :key="item.value"
              :label="item.label"
              :value="item.value"
            />
          </el-select>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="linkDialogVisible = false">取消</el-button>
        <el-button type="primary" @click="submitLink">保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import type {
  PlanAssignee,
  PlanDeliverable,
  PlanDependency,
  PlanLink,
  PlanMember,
  PlanScheduleWarning,
  PlanTask,
} from '../../types';
import { DEP_TYPE_OPTIONS, depTypeLabel, formatLag } from '../../utils/planSchedule';

interface Props {
  task: PlanTask | null;
  /** 全部任务（用于依赖页签解析 WBS/任务名） */
  tasks?: PlanTask[];
  /** 全部依赖 */
  dependencies?: PlanDependency[];
  /** 当前计划的排期告警（手动任务冲突） */
  warnings?: PlanScheduleWarning[];
  /** 项目成员（用于资源选择器，仅项目成员可分配） */
  members?: PlanMember[];
  editable?: boolean;
}

const props = withDefaults(defineProps<Props>(), {
  tasks: () => [],
  dependencies: () => [],
  warnings: () => [],
  members: () => [],
  editable: false,
});

const emit = defineEmits<{
  (e: 'update', payload: { taskId: number; patch: Record<string, unknown> }): void;
  (
    e: 'update-dependency',
    payload: { dependencyId: number; patch: { depType?: string; lagDays?: number } }
  ): void;
  (e: 'delete-dependency', payload: { dependencyId: number }): void;
  (e: 'open-dependencies', payload: { direction: 'predecessor' | 'successor' }): void;
  (
    e: 'create-assignee',
    payload: {
      taskId: number;
      userId: number;
      allocationPct: number;
      plannedHours: number | null;
      role: string | null;
    }
  ): void;
  (
    e: 'update-assignee',
    payload: {
      taskId: number;
      assigneeId: number;
      patch: { allocationPct: number; plannedHours: number | null; role: string | null };
    }
  ): void;
  (e: 'delete-assignee', payload: { taskId: number; assigneeId: number }): void;
  (
    e: 'create-deliverable',
    payload: { taskId: number; name: string; description: string | null }
  ): void;
  (
    e: 'update-deliverable',
    payload: { deliverableId: number; patch: { name: string; description: string | null } }
  ): void;
  (e: 'delete-deliverable', payload: { deliverableId: number }): void;
  (
    e: 'create-link',
    payload: { taskId: number; title: string; url: string; linkType: string }
  ): void;
  (
    e: 'update-link',
    payload: { linkId: number; patch: { title: string; url: string; linkType: string } }
  ): void;
  (e: 'delete-link', payload: { linkId: number }): void;
}>();

const activeTab = ref('task');
const submitting = ref(false);

defineExpose({
  /** 供父组件切换到指定页签（如资源列点击跳转） */
  setTab(tab: string) {
    activeTab.value = tab;
  },
});

const form = reactive({
  name: '',
  taskType: 'task',
  startDate: '' as string | null,
  endDate: '' as string | null,
  durationDays: 1,
  progress: 0,
  priority: 'normal',
  scheduleMode: 'auto',
  notes: '',
});

const snapshot = ref('');

function serialize() {
  return JSON.stringify(form);
}

const dirty = computed(() => serialize() !== snapshot.value);

function syncForm() {
  const task = props.task;
  if (!task) return;
  form.name = task.name;
  form.taskType = task.taskType;
  form.startDate = task.startDate;
  form.endDate = task.endDate;
  form.durationDays = task.durationDays ?? 0;
  form.progress = task.progress ?? 0;
  form.priority = task.priority || 'normal';
  form.scheduleMode = task.scheduleMode || 'auto';
  form.notes = task.notes || '';
  snapshot.value = serialize();
}

// 切换任务时重置表单；任务对象被外部更新且表单未修改时同步最新值
watch(
  () => props.task?.id,
  () => syncForm(),
  { immediate: true }
);
watch(
  () => props.task,
  (task) => {
    if (!task) return;
    if (!dirty.value) {
      syncForm();
      return;
    }
    // 保存成功后父组件回传的新任务与当前表单一致，视为已生效
    if (matchesForm(task)) snapshot.value = serialize();
  }
);

/** 判断服务端任务是否已与当前表单一致 */
function matchesForm(task: PlanTask) {
  return (
    task.name === form.name.trim() &&
    task.taskType === form.taskType &&
    (task.startDate || null) === (form.startDate || null) &&
    (task.endDate || null) === (form.endDate || null) &&
    Number(task.durationDays ?? 0) === Number(form.durationDays ?? 0) &&
    Number(task.progress ?? 0) === Number(form.progress ?? 0) &&
    task.priority === form.priority &&
    task.scheduleMode === form.scheduleMode &&
    (task.notes || '') === form.notes
  );
}

/** 里程碑开关：开启写入 milestone 且工期归零 */
const milestoneSwitch = computed({
  get: () => form.taskType === 'milestone',
  set: (value: boolean) => {
    if (value) {
      form.taskType = 'milestone';
      form.durationDays = 0;
    } else {
      form.taskType = 'task';
    }
  },
});

watch(
  () => form.taskType,
  (type) => {
    if (type === 'milestone') form.durationDays = 0;
  }
);

function save() {
  const task = props.task;
  if (!task || !props.editable) return;
  const name = form.name.trim();
  if (!name) {
    ElMessage.warning('任务名称不能为空');
    return;
  }

  const patch: Record<string, unknown> = {};
  if (name !== task.name) patch.name = name;
  if (form.taskType !== task.taskType) patch.taskType = form.taskType;
  if ((form.startDate || null) !== task.startDate) patch.startDate = form.startDate || null;
  if ((form.endDate || null) !== task.endDate) patch.endDate = form.endDate || null;
  if (Number(form.durationDays) !== task.durationDays) patch.durationDays = Number(form.durationDays);
  if (Number(form.progress) !== task.progress) patch.progress = Number(form.progress);
  if (form.priority !== task.priority) patch.priority = form.priority;
  if (form.scheduleMode !== task.scheduleMode) patch.scheduleMode = form.scheduleMode;
  const notes = form.notes.trim() ? form.notes : null;
  if (notes !== task.notes) patch.notes = notes;

  if (!Object.keys(patch).length) {
    snapshot.value = serialize();
    return;
  }

  submitting.value = true;
  emit('update', { taskId: task.id, patch });
  // 父组件请求完成后会回传最新任务；此处短暂禁用避免重复提交
  window.setTimeout(() => {
    submitting.value = false;
  }, 600);
}

/** 仅允许 http/https 链接，避免 javascript: 协议注入 */
function safeUrl(url: string) {
  return /^https?:\/\//i.test(url) ? url : '#';
}

/** 判断是否合法的 http/https 地址 */
function isHttpUrl(url: string) {
  try {
    const parsed = new URL(url);
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && !!parsed.hostname;
  } catch {
    return false;
  }
}

// ==================== 资源分配 ====================
const ROLE_LABELS: Record<string, string> = {
  manager: '项目经理',
  leader: '小组长',
  member: '成员',
};

const assigneeDialogVisible = ref(false);
const assigneeEditing = ref<PlanAssignee | null>(null);
const assigneeForm = reactive({
  userId: null as number | null,
  allocationPct: 100,
  plannedHours: null as number | null,
  role: '',
});

/** 可分配成员按项目小组分组（排除已分配成员） */
const memberGroups = computed(() => {
  const assigned = new Set((props.task?.assignees || []).map((item) => item.userId));
  const groups = new Map<string, { userId: number; label: string }[]>();
  for (const member of props.members) {
    if (assigned.has(member.userId)) continue;
    const displayName = member.displayName || member.username;
    const roleLabel = ROLE_LABELS[member.projectRole] || member.projectRole;
    const option = {
      userId: member.userId,
      label: `${displayName}（${member.username}）· ${roleLabel}`,
    };
    const groupName =
      member.groupNames && member.groupNames.length ? member.groupNames[0] : '未分组';
    const bucket = groups.get(groupName);
    if (bucket) bucket.push(option);
    else groups.set(groupName, [option]);
  }
  return [...groups.entries()]
    .sort((a, b) => a[0].localeCompare(b[0], 'zh-CN'))
    .map(([label, options]) => ({
      label,
      options: options.sort((a, b) => a.label.localeCompare(b.label, 'zh-CN')),
    }));
});

function normalizePct(value: number | null | undefined) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 100;
  return Math.max(0, Math.min(100, Math.round(num)));
}

function normalizeHours(value: number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const num = Number(value);
  return Number.isFinite(num) && num >= 0 ? num : null;
}

function openAssigneeDialog(assignee?: PlanAssignee) {
  if (!props.editable) return;
  assigneeEditing.value = assignee || null;
  if (assignee) {
    assigneeForm.userId = assignee.userId;
    assigneeForm.allocationPct = assignee.allocationPct;
    assigneeForm.plannedHours = assignee.plannedHours;
    assigneeForm.role = assignee.role || '';
  } else {
    assigneeForm.userId = null;
    assigneeForm.allocationPct = 100;
    assigneeForm.plannedHours = null;
    assigneeForm.role = '';
  }
  assigneeDialogVisible.value = true;
}

function submitAssignee() {
  const task = props.task;
  if (!task || !props.editable) return;
  const allocationPct = normalizePct(assigneeForm.allocationPct);
  const plannedHours = normalizeHours(assigneeForm.plannedHours);
  const role = assigneeForm.role.trim() || null;

  if (assigneeEditing.value) {
    emit('update-assignee', {
      taskId: task.id,
      assigneeId: assigneeEditing.value.id,
      patch: { allocationPct, plannedHours, role },
    });
  } else {
    if (assigneeForm.userId === null) {
      ElMessage.warning('请选择项目成员');
      return;
    }
    emit('create-assignee', {
      taskId: task.id,
      userId: assigneeForm.userId,
      allocationPct,
      plannedHours,
      role,
    });
  }
  assigneeDialogVisible.value = false;
}

async function removeAssignee(assignee: PlanAssignee) {
  const task = props.task;
  if (!task || !props.editable) return;
  const name = assignee.displayName || assignee.username;
  try {
    await ElMessageBox.confirm(`确定移除资源「${name}」？`, '移除资源', {
      type: 'warning',
      confirmButtonText: '移除',
      cancelButtonText: '取消',
    });
  } catch {
    return;
  }
  emit('delete-assignee', { taskId: task.id, assigneeId: assignee.id });
}

// ==================== 交付物 ====================
const deliverableDialogVisible = ref(false);
const deliverableEditing = ref<PlanDeliverable | null>(null);
const deliverableForm = reactive({ name: '', description: '' });

function openDeliverableDialog(deliverable?: PlanDeliverable) {
  if (!props.editable) return;
  deliverableEditing.value = deliverable || null;
  deliverableForm.name = deliverable?.name || '';
  deliverableForm.description = deliverable?.description || '';
  deliverableDialogVisible.value = true;
}

function submitDeliverable() {
  const task = props.task;
  if (!task || !props.editable) return;
  const name = deliverableForm.name.trim();
  if (!name) {
    ElMessage.warning('交付物名称不能为空');
    return;
  }
  const description = deliverableForm.description.trim() || null;
  if (deliverableEditing.value) {
    emit('update-deliverable', {
      deliverableId: deliverableEditing.value.id,
      patch: { name, description },
    });
  } else {
    emit('create-deliverable', { taskId: task.id, name, description });
  }
  deliverableDialogVisible.value = false;
}

async function removeDeliverable(deliverable: PlanDeliverable) {
  if (!props.editable) return;
  try {
    await ElMessageBox.confirm(`确定删除交付物「${deliverable.name}」？`, '删除交付物', {
      type: 'warning',
      confirmButtonText: '删除',
      cancelButtonText: '取消',
    });
  } catch {
    return;
  }
  emit('delete-deliverable', { deliverableId: deliverable.id });
}

// ==================== 链接 ====================
const LINK_TYPE_OPTIONS = [
  { value: 'hyperlink', label: '超链接' },
  { value: 'attachment', label: '附件地址' },
];

const linkDialogVisible = ref(false);
const linkEditing = ref<PlanLink | null>(null);
const linkForm = reactive({ title: '', url: '', linkType: 'hyperlink' });

function linkTypeLabel(type: string) {
  return LINK_TYPE_OPTIONS.find((item) => item.value === type)?.label || type;
}

function openLinkDialog(link?: PlanLink) {
  if (!props.editable) return;
  linkEditing.value = link || null;
  linkForm.title = link?.title || '';
  linkForm.url = link?.url || '';
  linkForm.linkType = link?.linkType || 'hyperlink';
  linkDialogVisible.value = true;
}

function submitLink() {
  const task = props.task;
  if (!task || !props.editable) return;
  const title = linkForm.title.trim();
  const url = linkForm.url.trim();
  if (!title) {
    ElMessage.warning('链接标题不能为空');
    return;
  }
  if (!url) {
    ElMessage.warning('链接地址不能为空');
    return;
  }
  if (!isHttpUrl(url)) {
    ElMessage.warning('链接地址仅允许 http/https 协议');
    return;
  }
  if (linkEditing.value) {
    emit('update-link', {
      linkId: linkEditing.value.id,
      patch: { title, url, linkType: linkForm.linkType },
    });
  } else {
    emit('create-link', { taskId: task.id, title, url, linkType: linkForm.linkType });
  }
  linkDialogVisible.value = false;
}

async function removeLink(link: PlanLink) {
  if (!props.editable) return;
  try {
    await ElMessageBox.confirm(`确定删除链接「${link.title || link.url}」？`, '删除链接', {
      type: 'warning',
      confirmButtonText: '删除',
      cancelButtonText: '取消',
    });
  } catch {
    return;
  }
  emit('delete-link', { linkId: link.id });
}

// ==================== 依赖页签 ====================
const taskMap = computed(() => new Map(props.tasks.map((item) => [item.id, item])));

interface DependencyRow {
  dep: PlanDependency;
  linked: PlanTask | null;
}

function buildRows(direction: 'predecessor' | 'successor'): DependencyRow[] {
  const current = props.task;
  if (!current) return [];
  return props.dependencies
    .filter((dep) =>
      direction === 'predecessor'
        ? dep.successorId === current.id
        : dep.predecessorId === current.id
    )
    .map((dep) => ({
      dep,
      linked: taskMap.value.get(direction === 'predecessor' ? dep.predecessorId : dep.successorId) || null,
    }))
    .sort((a, b) => {
      const left = a.linked?.wbsCode || '';
      const right = b.linked?.wbsCode || '';
      return left.localeCompare(right, undefined, { numeric: true });
    });
}

const predecessorRows = computed(() => buildRows('predecessor'));
const successorRows = computed(() => buildRows('successor'));

/** 当前任务的排期告警 */
const taskWarnings = computed(() => {
  const id = props.task?.id;
  if (id === undefined) return [];
  return props.warnings.filter((warning) => warning.taskId === id);
});

const showManualWarning = computed(
  () => props.task?.scheduleMode === 'manual' && taskWarnings.value.length > 0
);

function updateDependencyType(dep: PlanDependency, value: string) {
  if (!props.editable || !value || value === dep.depType) return;
  emit('update-dependency', { dependencyId: dep.id, patch: { depType: value } });
}

function updateDependencyLag(dep: PlanDependency, value: number | null | undefined) {
  if (!props.editable) return;
  const raw = Number(value);
  if (!Number.isFinite(raw)) return;
  const lagDays = Math.max(-365, Math.min(365, Math.trunc(raw)));
  if (lagDays === dep.lagDays) return;
  emit('update-dependency', { dependencyId: dep.id, patch: { lagDays } });
}

async function removeDependency(row: DependencyRow) {
  if (!props.editable) return;
  const label = row.linked ? `${row.linked.wbsCode} ${row.linked.name}` : `#${row.dep.id}`;
  try {
    await ElMessageBox.confirm(`确定删除与「${label}」的依赖？`, '删除依赖', {
      type: 'warning',
      confirmButtonText: '删除',
      cancelButtonText: '取消',
    });
  } catch {
    return;
  }
  emit('delete-dependency', { dependencyId: row.dep.id });
}

function openDependencyEditor(direction: 'predecessor' | 'successor') {
  if (!props.editable) {
    ElMessage.warning('无权限编辑该项目计划');
    return;
  }
  emit('open-dependencies', { direction });
}
</script>

<style scoped>
.task-panel {
  height: 100%;
  display: flex;
  flex-direction: column;
  padding: 12px 14px;
  background: var(--bg-card);
  border: 1px solid var(--border-lighter);
  border-radius: var(--radius-lg);
  overflow: hidden;
}

.panel-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--border-lighter);
}

.panel-header-right {
  display: flex;
  align-items: center;
  gap: 6px;
}

.panel-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary);
}

.panel-tabs {
  margin-top: 4px;
  flex: 1;
  overflow: auto;
}

.panel-tabs :deep(.el-tabs__header) {
  margin-bottom: 10px;
}

.task-form :deep(.el-form-item) {
  margin-bottom: 10px;
}

.task-form :deep(.el-form-item__label) {
  font-size: 12px;
  color: var(--text-secondary);
  padding-bottom: 2px;
  line-height: 1.4;
}

.form-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 0 10px;
}

.w-full {
  width: 100%;
}

.task-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin: 4px 0 14px;
}

.section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin: 14px 0 8px;
}

.section-label {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-secondary);
}

.section-tip {
  font-weight: 400;
  color: var(--text-placeholder);
}

.empty-tip {
  font-size: 12px;
  color: var(--text-placeholder);
}

.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

/* 交付物 */
.deliverable-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.deliverable-item {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 9px;
  border: 1px solid var(--border-lighter);
  border-radius: var(--radius-base);
  background: var(--bg-card);
}

.deliverable-main {
  min-width: 0;
}

.deliverable-name {
  font-size: 13px;
  font-weight: 500;
  color: var(--text-primary);
}

.deliverable-desc {
  font-size: 12px;
  color: var(--text-secondary);
  margin-top: 2px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.item-actions {
  display: flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
}

.item-actions :deep(.el-button) {
  margin-left: 0;
}

/* 依赖 */
.dep-warning {
  margin: 4px 0 12px;
}

.warning-line {
  font-size: 12px;
  line-height: 1.6;
}

.dep-section {
  margin-bottom: 16px;
}

.dep-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
}

.dep-section-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-secondary);
}

.dep-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.dep-item {
  padding: 7px 9px;
  border: 1px solid var(--border-lighter);
  border-radius: var(--radius-base);
  background: var(--bg-card);
}

.dep-main {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.dep-wbs {
  font-size: 11px;
  color: var(--text-secondary);
  background: var(--fill-light);
  border-radius: 4px;
  padding: 1px 5px;
  flex-shrink: 0;
}

.dep-name {
  font-size: 13px;
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dep-controls {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 6px;
}

.dep-type {
  width: 136px;
  flex-shrink: 0;
}

.dep-lag {
  width: 64px;
  flex-shrink: 0;
}

.dep-readonly {
  font-size: 12px;
  color: var(--text-secondary);
  margin-top: 4px;
}

.resource-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.resource-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
}

.resource-avatar {
  width: 30px;
  height: 30px;
  border-radius: 50%;
  background: linear-gradient(135deg, #409eff 0%, #337ecc 100%);
  color: #fff;
  font-size: 13px;
  font-weight: 600;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.resource-info {
  min-width: 0;
  flex: 1;
}

.resource-name {
  font-size: 13px;
  font-weight: 500;
  color: var(--text-primary);
}

.resource-username {
  font-size: 12px;
  font-weight: 400;
  color: var(--text-placeholder);
  margin-left: 4px;
}

.resource-sub {
  font-size: 12px;
  color: var(--text-secondary);
  margin-top: 2px;
}

.link-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.link-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  border: 1px solid var(--border-lighter);
  border-radius: var(--radius-base);
  font-size: 13px;
  transition: background var(--transition-fast);
}

.link-item:hover {
  background: #ecf5ff;
}

.link-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--primary-color);
  text-decoration: none;
}

.link-title:hover {
  text-decoration: underline;
}

.link-type {
  flex-shrink: 0;
}

/* 弹窗 */
.dialog-form :deep(.el-form-item) {
  margin-bottom: 14px;
}

.field-with-suffix {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
}

.field-suffix {
  font-size: 12px;
  color: var(--text-secondary);
  flex-shrink: 0;
}

.dialog-tip {
  font-size: 12px;
  color: var(--text-placeholder);
}
</style>
