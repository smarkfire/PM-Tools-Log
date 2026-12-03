<template>
  <div class="page-container plan-editor">
    <!-- 顶部：计划名称与起止时间 -->
    <div class="plan-header">
      <div class="plan-header-left">
        <el-button link class="back-btn" @click="$router.push('/plans')">
          <el-icon><ArrowLeft /></el-icon>返回
        </el-button>
        <div class="plan-title-wrap">
          <div class="plan-title">
            <template v-if="headerEditing">
              <el-input
                v-model="headerName"
                class="name-editor"
                maxlength="200"
                placeholder="请输入计划名称"
                @keyup.enter="saveHeader"
              />
            </template>
            <template v-else>
              {{ plan?.name || '项目计划' }}
              <el-tag v-if="plan" size="small" type="info" effect="plain">
                v{{ plan.version }}
              </el-tag>
              <el-tag v-if="!canEdit" size="small" type="warning" effect="plain">只读</el-tag>
              <el-button
                v-if="canEdit && plan"
                link
                class="edit-btn"
                title="编辑计划信息"
                @click="beginHeaderEdit"
              >
                <el-icon><Edit /></el-icon>
              </el-button>
            </template>
          </div>
          <div class="plan-sub">项目 ID：{{ projectId }} · 共 {{ tasks.length }} 个任务</div>
        </div>
      </div>

      <div class="plan-dates">
        <template v-if="headerEditing">
          <el-date-picker
            v-model="headerStart"
            type="date"
            value-format="YYYY-MM-DD"
            placeholder="开始日期"
            size="default"
            class="date-picker"
          />
          <span class="date-sep">至</span>
          <el-date-picker
            v-model="headerEnd"
            type="date"
            value-format="YYYY-MM-DD"
            placeholder="结束日期"
            size="default"
            class="date-picker"
          />
          <el-button type="primary" :loading="saving" @click="saveHeader">保存</el-button>
          <el-button :disabled="saving" @click="cancelHeaderEdit">取消</el-button>
        </template>
        <template v-else>
          <span class="date-label">计划起止</span>
          <span class="date-value">
            {{ plan?.startDate || '—' }}
            <span class="date-sep">至</span>
            {{ plan?.endDate || '—' }}
          </span>
        </template>
      </div>
    </div>

    <!-- 工具栏 -->
    <div class="plan-toolbar">
      <div class="toolbar-left">
        <div class="gantt-toggle">
          <el-switch v-model="ganttVisible" @change="handleGanttToggle" />
          <span class="toggle-text">{{ ganttVisible ? '隐藏甘特图' : '显示甘特图' }}</span>
        </div>

        <template v-if="ganttVisible">
          <el-radio-group v-model="ganttZoom" size="small" @change="handleZoomChange">
            <el-radio-button label="day">日</el-radio-button>
            <el-radio-button label="week">周</el-radio-button>
            <el-radio-button label="month">月</el-radio-button>
          </el-radio-group>
          <el-tag v-if="criticalPath.hasCycle" size="small" type="warning" effect="plain">
            依赖成环，关键路径已隐藏
          </el-tag>
          <el-button size="small" @click="openGanttSettings">
            <el-icon><Setting /></el-icon>甘特图设置
          </el-button>
        </template>

        <el-input
          v-model="filterKeyword"
          size="small"
          clearable
          placeholder="筛选任务"
          class="task-filter"
        >
          <template #prefix>
            <el-icon><Search /></el-icon>
          </template>
        </el-input>

        <el-divider direction="vertical" />

        <template v-if="canEdit">
          <el-button-group>
            <el-button size="small" @click="addTask">
              <el-icon><Plus /></el-icon>添加任务
            </el-button>
            <el-button size="small" @click="addSubtask">
              <el-icon><Connection /></el-icon>添加子任务
            </el-button>
          </el-button-group>

          <el-dropdown trigger="click" @command="handleInsertCommand">
            <el-button size="small" class="insert-btn">
              插入<el-icon><ArrowDown /></el-icon>
            </el-button>
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item command="above">在上方插入</el-dropdown-item>
                <el-dropdown-item command="below">在下方插入</el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>

          <el-button size="small" :disabled="!selectedTask" @click="outdentTask">升级</el-button>
          <el-button size="small" :disabled="!selectedTask" @click="indentTask">降级</el-button>
          <el-button size="small" type="danger" plain :disabled="!selectedTask" @click="deleteTask">
            删除
          </el-button>

          <el-divider direction="vertical" />

          <span class="toolbar-label">样式</span>
          <el-radio-group v-model="styleTarget" size="small">
            <el-radio-button label="cell">单元格</el-radio-button>
            <el-radio-button label="row">整行</el-radio-button>
          </el-radio-group>
          <el-select
            :model-value="currentFontFamily"
            size="small"
            class="style-select style-font"
            placeholder="字体"
            clearable
            :disabled="!hasStyleTarget"
            @change="onFontFamilyChange"
          >
            <el-option
              v-for="item in FONT_FAMILIES"
              :key="item.value"
              :label="item.label"
              :value="item.value"
            />
          </el-select>
          <el-select
            :model-value="currentFontSize"
            size="small"
            class="style-select style-size"
            placeholder="字号"
            clearable
            :disabled="!hasStyleTarget"
            @change="onFontSizeChange"
          >
            <el-option v-for="size in FONT_SIZES" :key="size" :label="`${size}`" :value="size" />
          </el-select>
          <el-button-group>
            <el-button
              size="small"
              :type="currentBold ? 'primary' : 'default'"
              :disabled="!hasStyleTarget"
              title="加粗"
              @click="toggleBold"
            >
              <b>B</b>
            </el-button>
            <el-button
              size="small"
              :type="currentItalic ? 'primary' : 'default'"
              :disabled="!hasStyleTarget"
              title="斜体"
              @click="toggleItalic"
            >
              <i>I</i>
            </el-button>
            <el-button
              size="small"
              :type="currentUnderline ? 'primary' : 'default'"
              :disabled="!hasStyleTarget"
              title="下划线"
              @click="toggleUnderline"
            >
              <span class="style-u">U</span>
            </el-button>
            <el-button
              size="small"
              :type="currentStrike ? 'primary' : 'default'"
              :disabled="!hasStyleTarget"
              title="删除线"
              @click="toggleStrike"
            >
              <span class="style-s">S</span>
            </el-button>
          </el-button-group>
          <el-button-group>
            <el-button
              size="small"
              :type="currentAlign === 'left' ? 'primary' : 'default'"
              :disabled="!hasStyleTarget"
              title="左对齐"
              @click="setAlign('left')"
            >
              左
            </el-button>
            <el-button
              size="small"
              :type="currentAlign === 'center' ? 'primary' : 'default'"
              :disabled="!hasStyleTarget"
              title="居中"
              @click="setAlign('center')"
            >
              中
            </el-button>
            <el-button
              size="small"
              :type="currentAlign === 'right' ? 'primary' : 'default'"
              :disabled="!hasStyleTarget"
              title="右对齐"
              @click="setAlign('right')"
            >
              右
            </el-button>
          </el-button-group>
          <el-button
            size="small"
            :type="currentWrap ? 'primary' : 'default'"
            :disabled="!hasStyleTarget"
            title="自动换行"
            @click="toggleWrap"
          >
            换行
          </el-button>
          <el-color-picker
            :model-value="currentTextColor"
            size="small"
            title="字体颜色"
            :disabled="!hasStyleTarget"
            @change="onTextColorChange"
          />
          <el-color-picker
            :model-value="currentBackground"
            size="small"
            title="背景色"
            :disabled="!hasStyleTarget"
            @change="onBackgroundColorChange"
          />
          <el-button size="small" :disabled="!hasStyleTarget" @click="clearStyle">
            清除格式
          </el-button>

          <el-divider direction="vertical" />

          <el-button size="small" @click="openColumnManager">
            <el-icon><Grid /></el-icon>列管理
          </el-button>
        </template>

        <el-button size="small" @click="openPlanSettings">
          <el-icon><Setting /></el-icon>计划设置
        </el-button>

        <el-button size="small" class="version-btn" @click="openVersionPanel">
          <el-icon><Clock /></el-icon>版本
          <el-tag
            v-if="plan"
            size="small"
            type="info"
            effect="plain"
            round
            class="version-badge"
          >
            v{{ plan.version }}
          </el-tag>
        </el-button>

        <el-button
          v-if="canManageShares"
          size="small"
          class="share-btn"
          @click="shareDialogVisible = true"
        >
          <el-icon><Share /></el-icon>分享
        </el-button>

        <el-dropdown
          trigger="click"
          :disabled="exporting || excelExporting"
          @command="handleExportCommand"
        >
          <el-button size="small" :loading="exporting || excelExporting">
            <el-icon><Download /></el-icon>导出
            <el-icon><ArrowDown /></el-icon>
          </el-button>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item command="excel" :disabled="excelExporting">
                导出 Excel
              </el-dropdown-item>
              <el-dropdown-item divided command="gantt:view:1" :disabled="!ganttVisible">
                导出甘特图（当前视图 · 1x）
              </el-dropdown-item>
              <el-dropdown-item command="gantt:view:2" :disabled="!ganttVisible">
                导出甘特图（当前视图 · 2x）
              </el-dropdown-item>
              <el-dropdown-item command="gantt:full:1" :disabled="!ganttVisible">
                导出甘特图（完整时间轴 · 1x）
              </el-dropdown-item>
              <el-dropdown-item command="gantt:full:2" :disabled="!ganttVisible">
                导出甘特图（完整时间轴 · 2x）
              </el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>

        <el-button v-if="canEdit" size="small" @click="openImportWizard">
          <el-icon><Upload /></el-icon>导入
        </el-button>

        <el-divider v-if="canEdit" direction="vertical" />

        <el-button v-if="canEdit" size="small" type="primary" plain @click="openAiPlan">
          <el-icon><MagicStick /></el-icon>AI 生成
        </el-button>
        <el-button size="small" @click="openAiReview">
          <el-icon><CircleCheck /></el-icon>AI 质检
        </el-button>
        <el-button size="small" @click="openAiRuns">
          <el-icon><Document /></el-icon>AI 记录
        </el-button>
      </div>
      <div class="toolbar-right">
        <span class="task-count">任务 {{ tasks.length }} 项</span>
      </div>
    </div>

    <!-- 手动排期冲突告警（自动任务不受影响） -->
    <el-alert
      v-if="warningMessages.length"
      type="warning"
      :closable="false"
      show-icon
      class="schedule-warning"
    >
      <template #title>
        检测到 {{ warningMessages.length }} 条依赖冲突：手动任务不会被自动改写，请调整日期或切换为自动排期
      </template>
      <ul class="warning-list">
        <li v-for="(message, index) in warningMessages.slice(0, 5)" :key="index">{{ message }}</li>
      </ul>
      <div v-if="warningMessages.length > 5" class="warning-more">
        另有 {{ warningMessages.length - 5 }} 条冲突，见任务行黄色标记
      </div>
    </el-alert>

    <!-- 主体：左侧 WBS 表 + 甘特图（共用可见行与滚动），右侧任务面板 -->
    <div v-loading="loading" class="plan-body">
      <div class="plan-workspace">
        <div
          class="pane-table"
          :style="ganttVisible ? { flex: `0 0 ${splitPct}%` } : { flex: '1 1 auto' }"
        >
          <WbsTable
            ref="wbsTableRef"
            :tasks="tasks"
            :columns="columns"
            :dependencies="dependencies"
            :selected-id="selectedTaskId"
            :selected-cell="selectedCell"
            :selected-cells="selectedCells"
            :loading="loading"
            :editable="canEdit"
            :warning-task-ids="warningTaskIds"
            :visible-rows="visibleTasks"
            :collapsed-ids="collapsedTaskIds"
            :row-height="ganttRowHeight"
            :header-height="GANTT_HEADER_HEIGHT"
            @select="handleSelect"
            @cell-select="handleCellSelect"
            @toggle-collapse="handleToggleCollapse"
            @scroll="handleTableScroll"
            @update-task="handleTaskUpdate"
            @move-task="handleMoveTask"
            @context-action="handleContextAction"
            @edit-dependencies="handleEditDependencies"
            @open-assignees="handleOpenAssignees"
          />
        </div>

        <template v-if="ganttVisible">
          <div class="pane-resizer" title="拖动调整宽度" @mousedown.prevent="startResize"></div>
          <div class="pane-gantt">
            <GanttChart
              ref="ganttRef"
              :rows="visibleTasks"
              :dependencies="dependencies"
              :selected-id="selectedTaskId"
              :calendar="plan?.calendar || null"
              :settings="ganttSettings"
              :editable="canEdit"
              :critical-task-ids="effectiveCriticalTaskIds"
              :critical-dependency-ids="effectiveCriticalDependencyIds"
              @select="handleGanttSelect"
              @scroll="handleGanttScroll"
              @update-dates="handleGanttDatesChange"
            />
          </div>
        </template>
      </div>

      <TaskPanel
        ref="taskPanelRef"
        :task="selectedTask"
        :tasks="tasks"
        :dependencies="dependencies"
        :warnings="manualWarnings"
        :members="members"
        :editable="canEdit"
        class="plan-right"
        @update="handleTaskUpdate"
        @update-dependency="handleDependencyPatch"
        @delete-dependency="handleDependencyDelete"
        @open-dependencies="handleOpenDependencies"
        @create-assignee="handleCreateAssignee"
        @update-assignee="handleUpdateAssignee"
        @delete-assignee="handleDeleteAssignee"
        @create-deliverable="handleCreateDeliverable"
        @update-deliverable="handleUpdateDeliverable"
        @delete-deliverable="handleDeleteDeliverable"
        @create-link="handleCreateLink"
        @update-link="handleUpdateLink"
        @delete-link="handleDeleteLink"
      />
    </div>

    <!-- 列管理 -->
    <ColumnManagerDialog
      v-model="columnDialogVisible"
      :project-id="projectId"
      :columns="columns"
      :base-version="plan?.version ?? 1"
      @saved="handleColumnsSaved"
      @conflict="handleColumnConflict"
    />

    <!-- 依赖编辑（前置/后置任务） -->
    <DependencyDialog
      v-model="depDialogVisible"
      :task="depDialogTask"
      :direction="depDialogDirection"
      :tasks="tasks"
      :dependencies="dependencies"
      :editable="canEdit"
      :saving="depSaving"
      @submit="handleDependencySubmit"
    />

    <!-- 计划设置（工作日历） -->
    <PlanSettingsDialog
      v-model="calendarDialogVisible"
      :plan="plan"
      :editable="canEdit"
      :saving="calendarSaving"
      @save="handleCalendarSave"
    />

    <!-- 甘特图显示配置 -->
    <GanttSettingsDialog
      v-model="ganttSettingsDialogVisible"
      :settings="ganttSettings"
      :editable="canEdit"
      :saving="ganttSettingsSaving"
      @save="handleGanttSettingsSave"
    />

    <!-- 版本管理 -->
    <VersionPanel
      v-model="versionPanelVisible"
      :project-id="projectId"
      :base-version="plan?.version ?? 1"
      :can-edit="canEdit"
      :can-restore="canRestoreVersion"
      @restored="handleVersionRestored"
      @conflict="handleVersionConflict"
    />

    <!-- 免登录分享 -->
    <ShareDialog v-model="shareDialogVisible" :project-id="projectId" />

    <!-- Excel 导入向导 -->
    <ImportWizard
      v-model="importWizardVisible"
      :project-id="projectId"
      :base-version="plan?.version ?? 1"
      @imported="handleImported"
      @conflict="handleImportConflict"
    />

    <!-- AI 生成计划（仅编辑者可见） -->
    <AiPlanDialog
      v-if="canEdit"
      v-model="aiPlanVisible"
      :project-id="projectId"
      :base-version="plan?.version ?? 1"
      :existing-task-count="tasks.length"
      @applied="handleAiApplied"
      @conflict="handleAiConflict"
    />

    <!-- AI 计划质检（项目成员均可用） -->
    <AiReviewPanel
      v-model="aiReviewVisible"
      :project-id="projectId"
      :plan-name="plan?.name || ''"
      @locate="handleAiLocate"
    />

    <!-- AI 运行记录（只读，项目可见） -->
    <AiRunsDrawer v-model="aiRunsVisible" :project-id="projectId" />

    <!-- 单元格样式（右键“字体/字号/颜色…”） -->
    <el-dialog v-model="styleDialogVisible" title="单元格样式" width="400px">
      <el-form label-width="76px" size="small">
        <el-form-item label="字体">
          <el-select v-model="styleDraft.fontFamily" clearable placeholder="默认" style="width: 100%">
            <el-option
              v-for="item in FONT_FAMILIES"
              :key="item.value"
              :label="item.label"
              :value="item.value"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="字号">
          <el-select v-model="styleDraft.fontSize" clearable placeholder="默认" style="width: 100%">
            <el-option v-for="size in FONT_SIZES" :key="size" :label="`${size}`" :value="size" />
          </el-select>
        </el-form-item>
        <el-form-item label="字形">
          <el-checkbox v-model="styleDraft.bold">加粗</el-checkbox>
          <el-checkbox v-model="styleDraft.italic">斜体</el-checkbox>
          <el-checkbox v-model="styleDraft.underline">下划线</el-checkbox>
          <el-checkbox v-model="styleDraft.strike">删除线</el-checkbox>
        </el-form-item>
        <el-form-item label="对齐">
          <el-radio-group v-model="styleDraft.align">
            <el-radio-button label="left">左</el-radio-button>
            <el-radio-button label="center">中</el-radio-button>
            <el-radio-button label="right">右</el-radio-button>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="自动换行">
          <el-switch v-model="styleDraft.wrap" />
        </el-form-item>
        <el-form-item label="文字颜色">
          <el-color-picker v-model="styleDraft.color" />
        </el-form-item>
        <el-form-item label="填充颜色">
          <el-color-picker v-model="styleDraft.background" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="styleDialogVisible = false">取消</el-button>
        <el-button type="primary" @click="applyStyleDraft">应用</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { planApi, projectApi } from '../../api';
import type { PlanDependencyMutationData, PlanTaskMutationData } from '../../api';
import { useUserStore } from '../../stores/user';
import type {
  Plan,
  PlanAiApplyResult,
  PlanCalendar,
  PlanCellStyle,
  PlanColumn,
  PlanCriticalPath,
  PlanDependency,
  PlanGanttDateChangePayload,
  PlanGanttSettings,
  PlanGanttZoom,
  PlanImportApplyResult,
  PlanMember,
  PlanScheduleWarning,
  PlanTask,
  PlanVersionRestoreResult,
} from '../../types';
import WbsTable from '../../components/plan/WbsTable.vue';
import GanttChart from '../../components/plan/GanttChart.vue';
import TaskPanel from '../../components/plan/TaskPanel.vue';
import ColumnManagerDialog from '../../components/plan/ColumnManagerDialog.vue';
import DependencyDialog from '../../components/plan/DependencyDialog.vue';
import PlanSettingsDialog from '../../components/plan/PlanSettingsDialog.vue';
import GanttSettingsDialog from '../../components/plan/GanttSettingsDialog.vue';
import VersionPanel from '../../components/plan/VersionPanel.vue';
import ShareDialog from '../../components/plan/ShareDialog.vue';
import ImportWizard from '../../components/plan/ImportWizard.vue';
import AiPlanDialog from '../../components/plan/AiPlanDialog.vue';
import AiReviewPanel from '../../components/plan/AiReviewPanel.vue';
import AiRunsDrawer from '../../components/plan/AiRunsDrawer.vue';
import {
  computeManualWarnings,
  normalizeCalendar,
} from '../../utils/planSchedule';
import { DEFAULT_PLAN_COLUMNS } from '../../utils/planColumns';
import { normalizeGanttSettings } from '../../utils/planGantt';
import type { DependencyDirection, DependencyOperation } from '../../utils/planSchedule';

interface TaskPatchEvent {
  taskId: number;
  patch: Record<string, unknown>;
}

interface MoveEvent {
  taskId: number;
  parentId: number | null;
  beforeTaskId?: number;
  afterTaskId?: number;
}

interface AssigneeCreateEvent {
  taskId: number;
  userId: number;
  allocationPct: number;
  plannedHours: number | null;
  role: string | null;
}

interface AssigneeUpdateEvent {
  taskId: number;
  assigneeId: number;
  patch: { allocationPct: number; plannedHours: number | null; role: string | null };
}

interface DeliverableSaveEvent {
  name: string;
  description: string | null;
}

interface LinkSaveEvent {
  title: string;
  url: string;
  linkType: string;
}

interface CellRef {
  taskId: number;
  columnKey: string;
}

const route = useRoute();
const userStore = useUserStore();

const projectId = computed(() => parseInt(route.params.projectId as string, 10));

const loading = ref(false);
const saving = ref(false);

const plan = ref<Plan | null>(null);
const tasks = ref<PlanTask[]>([]);
const columns = ref<PlanColumn[]>([]);
const dependencies = ref<PlanDependency[]>([]);
const members = ref<PlanMember[]>([]);

const selectedTaskId = ref<number | null>(null);
const selectedTask = computed(
  () => tasks.value.find((t) => t.id === selectedTaskId.value) || null
);
const selectedCell = ref<CellRef | null>(null);
/** 多选单元格（Ctrl 追加/取消，Shift 矩形连选） */
const selectedCells = ref<CellRef[]>([]);

/** 当前可见列顺序（与 WbsTable 渲染一致，用于 Shift 连选范围） */
const visibleColumns = computed(() =>
  (columns.value.length ? columns.value : DEFAULT_PLAN_COLUMNS)
    .filter((col) => col.visible)
    .sort((a, b) => a.sortOrder - b.sortOrder)
);

watch(selectedCell, (value) => {
  if (!value) selectedCells.value = [];
});

// ==================== 甘特图 / 表格共享视图状态 ====================
const GANTT_HEADER_HEIGHT = 34;

/** 甘特图配置（服务端 settings.gantt + 默认值，非法值自动回退） */
const ganttSettings = computed<PlanGanttSettings>(() => {
  const stored = ((plan.value?.settings || {}) as Record<string, unknown>).gantt;
  return normalizeGanttSettings(stored as Partial<PlanGanttSettings> | null);
});

const ganttVisible = ref(true);
const ganttZoom = ref<PlanGanttZoom>('day');
const ganttRowHeight = computed(() =>
  Math.max(16, Math.round(Number(ganttSettings.value.rowHeight) || 34))
);

/** 共享折叠状态与筛选条件（表格、甘特图都基于 visibleTasks 渲染） */
const collapsedIds = ref<Set<number>>(new Set());
const collapsedTaskIds = computed(() => [...collapsedIds.value]);
const filterKeyword = ref('');

const parentIds = computed(
  () => new Set(tasks.value.map((task) => task.parentId).filter((id): id is number => id !== null))
);

/** 可见行：折叠过滤 + 关键词筛选（保留命中任务的祖先作为层级上下文） */
const visibleTasks = computed<PlanTask[]>(() => {
  const collapsed = collapsedIds.value;
  const rows: PlanTask[] = [];
  let skipDepth = -1;
  for (const task of tasks.value) {
    if (skipDepth >= 0) {
      if (task.depth > skipDepth) continue;
      skipDepth = -1;
    }
    rows.push(task);
    if (collapsed.has(task.id) && parentIds.value.has(task.id)) {
      skipDepth = task.depth;
    }
  }

  const keyword = filterKeyword.value.trim().toLowerCase();
  if (!keyword) return rows;

  const matched = new Set<number>();
  for (const task of tasks.value) {
    if (
      task.name.toLowerCase().includes(keyword) ||
      task.wbsCode.toLowerCase().includes(keyword)
    ) {
      matched.add(task.id);
    }
  }
  if (!matched.size) return [];

  const taskMap = new Map(tasks.value.map((task) => [task.id, task]));
  const include = new Set(matched);
  for (const id of matched) {
    let parentId = taskMap.get(id)?.parentId ?? null;
    while (parentId !== null) {
      include.add(parentId);
      parentId = taskMap.get(parentId)?.parentId ?? null;
    }
  }
  return tasks.value.filter((task) => include.has(task.id));
});

// 关键路径
const criticalPath = ref<PlanCriticalPath>({
  criticalTaskIds: [],
  criticalDependencyIds: [],
  projectDuration: 0,
  hasCycle: false,
});
const showCriticalPath = computed(() => ganttSettings.value.criticalPath !== false);
const effectiveCriticalTaskIds = computed(() =>
  !showCriticalPath.value || criticalPath.value.hasCycle ? [] : criticalPath.value.criticalTaskIds
);
const effectiveCriticalDependencyIds = computed(() =>
  !showCriticalPath.value || criticalPath.value.hasCycle
    ? []
    : criticalPath.value.criticalDependencyIds
);

/** 关键路径重算签名（任务日期/类型/工期 + 依赖 + 工作日历） */
const scheduleSignature = computed(() =>
  JSON.stringify({
    tasks: tasks.value.map((task) => [
      task.id,
      task.startDate,
      task.endDate,
      task.durationDays,
      task.taskType,
      task.scheduleMode,
    ]),
    deps: dependencies.value.map((dep) => [
      dep.id,
      dep.predecessorId,
      dep.successorId,
      dep.depType,
      dep.lagDays,
    ]),
    calendar: plan.value?.calendar || null,
  })
);

// 表格 / 甘特图的实例引用与滚动同步
const wbsTableRef = ref<InstanceType<typeof WbsTable> | null>(null);
const ganttRef = ref<InstanceType<typeof GanttChart> | null>(null);
const splitPct = ref(44);
let syncingScroll = false;
let scrollSyncRaf = 0;
let pendingScroll: { source: 'table' | 'gantt'; top: number } | null = null;
let resizing = false;
let resizeStartX = 0;
let resizeStartPct = 52;
let criticalTimer: ReturnType<typeof setTimeout> | null = null;


// 任务面板（用于资源列点击后切换页签）
const taskPanelRef = ref<InstanceType<typeof TaskPanel> | null>(null);

// 计划信息编辑
const headerEditing = ref(false);
const headerName = ref('');
const headerStart = ref('');
const headerEnd = ref('');

// 单元格样式编辑目标
const styleTarget = ref<'cell' | 'row'>('cell');
const columnDialogVisible = ref(false);

// 依赖编辑弹窗
const depDialogVisible = ref(false);
const depDialogTaskId = ref<number | null>(null);
const depDialogDirection = ref<DependencyDirection>('predecessor');
const depSaving = ref(false);
const depDialogTask = computed(
  () => tasks.value.find((task) => task.id === depDialogTaskId.value) || null
);

// 计划设置弹窗（工作日历）
const calendarDialogVisible = ref(false);
const calendarSaving = ref(false);

// 版本管理抽屉
const versionPanelVisible = ref(false);

// 免登录分享弹窗（仅总监/管理员、项目经理可见入口）
const shareDialogVisible = ref(false);

// Excel 导入向导 / 导出
const importWizardVisible = ref(false);
const excelExporting = ref(false);

// AI 生成 / 质检
const aiPlanVisible = ref(false);
const aiReviewVisible = ref(false);
const aiRunsVisible = ref(false);

// 甘特图设置弹窗与 PNG 导出
const ganttSettingsDialogVisible = ref(false);
const ganttSettingsSaving = ref(false);
const exporting = ref(false);
const projectName = ref('');

/** 导出图片标题：项目名 + 计划名 */
const exportTitle = computed(
  () => `${projectName.value || `项目 ${projectId.value}`} · ${plan.value?.name || '项目计划'}`
);

/** 手动任务依赖冲突（前端按服务端同一日期口径计算，刷新后仍可见） */
const manualWarnings = computed<PlanScheduleWarning[]>(() =>
  computeManualWarnings(tasks.value, dependencies.value, plan.value?.calendar || null)
);

const warningTaskIds = computed(() => [
  ...new Set(
    manualWarnings.value
      .map((warning) => warning.taskId)
      .filter((id): id is number => typeof id === 'number')
  ),
]);

const warningMessages = computed(() =>
  manualWarnings.value.map((warning) => {
    const task = tasks.value.find((item) => item.id === warning.taskId);
    const prefix = task ? `${task.wbsCode} ${task.name}：` : '';
    return `${prefix}${warning.message}`;
  })
);

/** 当前用户在该项目的成员信息（用于判定编辑权限） */
const myMember = computed(() => members.value.find((m) => m.userId === userStore.user?.id));

/** 计划编辑权限：总监/管理员、项目经理、小组长可编辑，成员只读 */
const canEdit = computed(() => {
  if (userStore.isDirector) return true;
  const role = myMember.value?.projectRole;
  return role === 'manager' || role === 'leader';
});

/** 版本恢复/删除权限：总监/管理员、项目经理（小组长不可恢复） */
const canRestoreVersion = computed(() => {
  if (userStore.isDirector) return true;
  return myMember.value?.projectRole === 'manager';
});

/** 分享管理权限：总监/管理员、项目经理（与后端 canManagePlanShares 一致） */
const canManageShares = computed(() => {
  if (userStore.isDirector) return true;
  return myMember.value?.projectRole === 'manager';
});

// ==================== 加载 ====================
async function loadPlan() {
  const prevSelected = selectedTaskId.value;
  const prevCell = selectedCell.value;
  loading.value = true;
  try {
    const res = await planApi.getPlan(projectId.value);
    plan.value = res.data.plan;
    tasks.value = res.data.tasks || [];
    columns.value = res.data.columns || [];
    dependencies.value = res.data.dependencies || [];
    members.value = res.data.members || [];
    headerName.value = plan.value.name;
    headerStart.value = plan.value.startDate || '';
    headerEnd.value = plan.value.endDate || '';

    selectedTaskId.value =
      prevSelected !== null && tasks.value.some((t) => t.id === prevSelected) ? prevSelected : null;
    selectedCell.value =
      prevCell && tasks.value.some((t) => t.id === prevCell.taskId) ? prevCell : null;

    // 甘特图显隐与缩放来自计划设置
    const settings = ganttSettings.value;
    ganttVisible.value = settings.show !== false;
    ganttZoom.value =
      settings.zoom === 'week' || settings.zoom === 'month' ? settings.zoom : 'day';
  } finally {
    loading.value = false;
  }
}

// ==================== 任务树局部更新 ====================
function buildPreorder(list: PlanTask[]): PlanTask[] {
  const ids = new Set(list.map((t) => t.id));
  const children = new Map<number | null, PlanTask[]>();
  for (const task of list) {
    const parentId = task.parentId !== null && ids.has(task.parentId) ? task.parentId : null;
    const bucket = children.get(parentId);
    if (bucket) bucket.push(task);
    else children.set(parentId, [task]);
  }
  for (const bucket of children.values()) {
    bucket.sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
  }

  const result: PlanTask[] = [];
  const walk = (parentId: number | null, prefix: string, depth: number) => {
    const bucket = children.get(parentId) || [];
    bucket.forEach((task, index) => {
      const wbsCode = prefix ? `${prefix}.${index + 1}` : `${index + 1}`;
      result.push({ ...task, wbsCode, depth });
      walk(task.id, wbsCode, depth + 1);
    });
  };
  walk(null, '', 0);
  return result;
}

/** 用 affectedTasks 局部更新并按树重排（同步 version） */
function applyMutation(data: PlanTaskMutationData) {
  if (!data) return;
  const deleted = new Set(data.deletedTaskIds || []);
  const map = new Map(tasks.value.filter((t) => !deleted.has(t.id)).map((t) => [t.id, t]));
  for (const task of data.affectedTasks || []) map.set(task.id, task);
  tasks.value = buildPreorder([...map.values()]);
  if (plan.value) {
    plan.value.version = data.version;
    if (data.projectStartDate !== undefined) plan.value.startDate = data.projectStartDate;
    if (data.projectEndDate !== undefined) plan.value.endDate = data.projectEndDate;
  }
  if (selectedTaskId.value !== null && !tasks.value.some((t) => t.id === selectedTaskId.value)) {
    selectedTaskId.value = null;
    selectedCell.value = null;
  }
}

function isConflict(error: any) {
  return error?.response?.status === 409;
}

let conflictDialogOpen = false;

/** 409 冲突提示：询问是否立即刷新 */
async function promptConflict() {
  if (conflictDialogOpen) return;
  conflictDialogOpen = true;
  try {
    await ElMessageBox.confirm(
      '计划已被他人更新，当前修改未保存。是否立即刷新到最新数据？',
      '版本冲突',
      { type: 'warning', confirmButtonText: '刷新', cancelButtonText: '稍后' }
    );
    await loadPlan();
  } catch {
    // 用户选择稍后刷新
  } finally {
    conflictDialogOpen = false;
  }
}

/** 写操作统一处理：成功局部更新，失败回滚（409 提示刷新） */
async function runMutation(
  request: () => Promise<any>,
  successMessage?: string
): Promise<boolean> {
  try {
    const res = await request();
    applyMutation(res.data);
    if (successMessage) ElMessage.success(successMessage);
    return true;
  } catch (error: any) {
    const status = error?.response?.status;
    if (status === 409) {
      await promptConflict();
    } else if (status === 403) {
      ElMessage.warning('无权限编辑该项目计划');
    } else {
      // 失败回滚：重新拉取服务端数据，避免界面与版本不一致
      await loadPlan();
    }
    return false;
  }
}

// ==================== 资源 / 交付物 / 链接 ====================
/** 子资源写操作：按 affectedTasks 局部刷新并同步版本 */
function applyChildMutation(data: {
  version: number;
  affectedTasks?: PlanTask[];
}) {
  if (!data) return;
  const map = new Map(tasks.value.map((task) => [task.id, task]));
  for (const task of data.affectedTasks || []) map.set(task.id, task);
  tasks.value = buildPreorder([...map.values()]);
  if (plan.value) plan.value.version = data.version;
}

/** 子资源写操作统一处理：成功局部更新，失败回滚（409 刷新 / 403 友好提示） */
async function runChildMutation(
  request: () => Promise<any>,
  successMessage: string
): Promise<boolean> {
  if (!canEdit.value || !plan.value) return false;
  try {
    const res = await request();
    applyChildMutation(res.data);
    ElMessage.success(successMessage);
    return true;
  } catch (error: any) {
    const status = error?.response?.status;
    if (status === 409) {
      await promptConflict();
    } else if (status === 403) {
      ElMessage.warning('无权限编辑该项目计划');
    } else {
      ElMessage.error(error?.response?.data?.message || '操作失败，已刷新最新数据');
      await loadPlan();
    }
    return false;
  }
}

function handleOpenAssignees(payload: { taskId: number }) {
  selectedTaskId.value = payload.taskId;
  selectedCell.value = null;
  taskPanelRef.value?.setTab('assignees');
}

async function handleCreateAssignee(payload: AssigneeCreateEvent) {
  if (!plan.value) return;
  await runChildMutation(
    () =>
      planApi.createAssignee(projectId.value, payload.taskId, {
        userId: payload.userId,
        allocationPct: payload.allocationPct,
        plannedHours: payload.plannedHours,
        role: payload.role,
        baseVersion: plan.value!.version,
      }),
    '资源已分配'
  );
}

async function handleUpdateAssignee(payload: AssigneeUpdateEvent) {
  if (!plan.value) return;
  await runChildMutation(
    () =>
      planApi.updateAssignee(projectId.value, payload.taskId, payload.assigneeId, {
        ...payload.patch,
        baseVersion: plan.value!.version,
      }),
    '资源分配已更新'
  );
}

async function handleDeleteAssignee(payload: { taskId: number; assigneeId: number }) {
  if (!plan.value) return;
  await runChildMutation(
    () =>
      planApi.deleteAssignee(
        projectId.value,
        payload.taskId,
        payload.assigneeId,
        plan.value!.version
      ),
    '资源已移除'
  );
}

async function handleCreateDeliverable(payload: DeliverableSaveEvent & { taskId: number }) {
  if (!plan.value) return;
  await runChildMutation(
    () =>
      planApi.createDeliverable(projectId.value, payload.taskId, {
        name: payload.name,
        description: payload.description,
        baseVersion: plan.value!.version,
      }),
    '交付物已添加'
  );
}

async function handleUpdateDeliverable(payload: {
  deliverableId: number;
  patch: DeliverableSaveEvent;
}) {
  if (!plan.value) return;
  await runChildMutation(
    () =>
      planApi.updateDeliverable(projectId.value, payload.deliverableId, {
        ...payload.patch,
        baseVersion: plan.value!.version,
      }),
    '交付物已更新'
  );
}

async function handleDeleteDeliverable(payload: { deliverableId: number }) {
  if (!plan.value) return;
  await runChildMutation(
    () => planApi.deleteDeliverable(projectId.value, payload.deliverableId, plan.value!.version),
    '交付物已删除'
  );
}

async function handleCreateLink(payload: LinkSaveEvent & { taskId: number }) {
  if (!plan.value) return;
  await runChildMutation(
    () =>
      planApi.createLink(projectId.value, payload.taskId, {
        title: payload.title,
        url: payload.url,
        linkType: payload.linkType,
        baseVersion: plan.value!.version,
      }),
    '链接已添加'
  );
}

async function handleUpdateLink(payload: { linkId: number; patch: LinkSaveEvent }) {
  if (!plan.value) return;
  await runChildMutation(
    () =>
      planApi.updateLink(projectId.value, payload.linkId, {
        ...payload.patch,
        baseVersion: plan.value!.version,
      }),
    '链接已更新'
  );
}

async function handleDeleteLink(payload: { linkId: number }) {
  if (!plan.value) return;
  await runChildMutation(
    () => planApi.deleteLink(projectId.value, payload.linkId, plan.value!.version),
    '链接已删除'
  );
}

// ==================== 依赖关系 ====================
/** 依赖写操作返回后：更新版本/依赖列表/受影响任务日期（局部刷新） */
function applyDependencyMutation(data: PlanDependencyMutationData) {
  if (!data) return;
  if (plan.value) {
    plan.value.version = data.version;
    if (data.projectStartDate !== undefined) plan.value.startDate = data.projectStartDate;
    if (data.projectEndDate !== undefined) plan.value.endDate = data.projectEndDate;
  }

  if (data.deletedDependencyId) {
    dependencies.value = dependencies.value.filter(
      (dep) => dep.id !== data.deletedDependencyId
    );
  }
  if (data.dependency) {
    const index = dependencies.value.findIndex((dep) => dep.id === data.dependency!.id);
    if (index >= 0) dependencies.value.splice(index, 1, data.dependency);
    else dependencies.value.push(data.dependency);
  }

  const map = new Map(tasks.value.map((task) => [task.id, task]));
  for (const task of data.affectedTasks || []) map.set(task.id, task);
  tasks.value = buildPreorder([...map.values()]);

  if (selectedTaskId.value !== null && !tasks.value.some((t) => t.id === selectedTaskId.value)) {
    selectedTaskId.value = null;
    selectedCell.value = null;
  }
}

/** 环路径 ID → WBS 文本 */
function formatCycle(cycle: number[]) {
  return cycle
    .map((id) => tasks.value.find((task) => task.id === id)?.wbsCode || `#${id}`)
    .join(' → ');
}

/**
 * 依赖错误提示：
 * - 409 + cycle：依赖成环，展示环路径
 * - 409 + version：并发冲突，询问刷新
 * - 409 其它：重复依赖
 * - 400：自环/参数非法，展示后端消息
 */
async function handleDependencyError(error: any) {
  const status = error?.response?.status;
  const body = error?.response?.data;
  const cycle = body?.data?.cycle;
  if (status === 409 && Array.isArray(cycle)) {
    await ElMessageBox.alert(`依赖成环：${formatCycle(cycle)}`, '无法保存依赖', {
      type: 'error',
      confirmButtonText: '知道了',
    });
    return;
  }
  if (status === 409 && body?.data?.version !== undefined) {
    await promptConflict();
    return;
  }
  // 其余 4xx（重复依赖、自环、参数非法、无权限）已由 axios 拦截器统一提示
  if (!status) {
    ElMessage.error('依赖操作失败，已刷新最新数据');
  }
}

/** 顺序执行依赖写操作（新增/修改/删除），任一失败回滚并刷新 */
async function executeDependencyOperations(
  operations: DependencyOperation[],
  successMessage = '依赖已保存'
): Promise<boolean> {
  if (!canEdit.value || !plan.value) return false;
  if (!operations.length) return false;
  depSaving.value = true;
  try {
    for (const operation of operations) {
      if (operation.kind === 'create') {
        const res = await planApi.createDependency(projectId.value, {
          predecessorId: operation.predecessorId,
          successorId: operation.successorId,
          depType: operation.depType,
          lagDays: operation.lagDays,
          baseVersion: plan.value.version,
        });
        applyDependencyMutation(res.data);
      } else if (operation.kind === 'update') {
        const res = await planApi.updateDependency(projectId.value, operation.dependencyId, {
          depType: operation.depType,
          lagDays: operation.lagDays,
          baseVersion: plan.value.version,
        });
        applyDependencyMutation(res.data);
      } else {
        const res = await planApi.deleteDependency(
          projectId.value,
          operation.dependencyId,
          plan.value.version
        );
        applyDependencyMutation(res.data);
      }
    }
    ElMessage.success(successMessage);
    return true;
  } catch (error: any) {
    await handleDependencyError(error);
    // 失败回滚：重新拉取服务端数据，避免部分成功后界面与版本不一致
    await loadPlan();
    return false;
  } finally {
    depSaving.value = false;
  }
}

function openDependencyDialog(taskId: number, direction: DependencyDirection) {
  if (!canEdit.value) {
    ElMessage.warning('无权限编辑该项目计划');
    return;
  }
  depDialogTaskId.value = taskId;
  depDialogDirection.value = direction;
  depDialogVisible.value = true;
}

function handleEditDependencies(payload: {
  taskId: number;
  direction: 'predecessor' | 'successor';
}) {
  openDependencyDialog(payload.taskId, payload.direction);
  selectedTaskId.value = payload.taskId;
  selectedCell.value = null;
}

function handleOpenDependencies(payload: { direction: DependencyDirection }) {
  const task = selectedTask.value;
  if (!task) return;
  openDependencyDialog(task.id, payload.direction);
}

async function handleDependencySubmit(operations: DependencyOperation[]) {
  const ok = await executeDependencyOperations(operations, '依赖已保存');
  if (ok) depDialogVisible.value = false;
}

async function handleDependencyPatch(payload: {
  dependencyId: number;
  patch: { depType?: string; lagDays?: number };
}) {
  const dep = dependencies.value.find((item) => item.id === payload.dependencyId);
  if (!dep) return;
  await executeDependencyOperations([
    {
      kind: 'update',
      dependencyId: payload.dependencyId,
      depType: payload.patch.depType ?? dep.depType,
      lagDays: payload.patch.lagDays ?? dep.lagDays,
    },
  ], '依赖已更新');
}

async function handleDependencyDelete(payload: { dependencyId: number }) {
  await executeDependencyOperations(
    [{ kind: 'delete', dependencyId: payload.dependencyId }],
    '依赖已删除'
  );
}

// ==================== 计划设置（工作日历） ====================
function openPlanSettings() {
  calendarDialogVisible.value = true;
}

async function handleCalendarSave(calendar: PlanCalendar) {
  if (!plan.value) return;
  if (!canEdit.value) {
    ElMessage.warning('无权限编辑该项目计划');
    return;
  }
  calendarSaving.value = true;
  try {
    const res = await planApi.updatePlan(projectId.value, {
      calendar: normalizeCalendar(calendar),
      baseVersion: plan.value.version,
    });
    plan.value = res.data;
    calendarDialogVisible.value = false;
    ElMessage.success('工作日历已保存');
  } catch (error: any) {
    const status = error?.response?.status;
    if (status === 409) {
      await promptConflict();
    } else if (status === 403) {
      ElMessage.warning('无权限编辑该项目计划');
    } else {
      ElMessage.error(error?.response?.data?.message || '工作日历保存失败');
    }
  } finally {
    calendarSaving.value = false;
  }
}

// ==================== 版本管理 ====================
function openVersionPanel() {
  if (!plan.value) return;
  versionPanelVisible.value = true;
}

/** 恢复成功：用服务端返回的完整聚合数据整体刷新任务、依赖、列配置、甘特与关键路径 */
function handleVersionRestored(data: PlanVersionRestoreResult) {
  plan.value = data.plan;
  tasks.value = data.tasks || [];
  dependencies.value = data.dependencies || [];
  columns.value = data.columns || [];
  criticalPath.value = data.criticalPath || {
    criticalTaskIds: [],
    criticalDependencyIds: [],
    projectDuration: 0,
    hasCycle: false,
  };

  selectedTaskId.value = null;
  selectedCell.value = null;
  collapsedIds.value = new Set();
  filterKeyword.value = '';
  headerEditing.value = false;
  headerName.value = plan.value.name;
  headerStart.value = plan.value.startDate || '';
  headerEnd.value = plan.value.endDate || '';

  const settings = ganttSettings.value;
  ganttVisible.value = settings.show !== false;
  ganttZoom.value =
    settings.zoom === 'week' || settings.zoom === 'month' ? settings.zoom : 'day';
}

function handleVersionConflict() {
  promptConflict();
}

// ==================== 甘特图设置持久化 ====================
/** 深合并 gantt 配置（barColors 按颜色键合并），保存失败时回滚刷新 */
async function persistGanttSettings(patch: Partial<PlanGanttSettings>): Promise<boolean> {
  if (!plan.value) return false;
  const stored = ((plan.value.settings || {}) as Record<string, unknown>).gantt as
    | Record<string, unknown>
    | undefined;
  const storedColors = (stored?.barColors || {}) as Record<string, string>;
  const nextGantt: Record<string, unknown> = { ...(stored || {}), ...patch };
  if (patch.barColors) {
    nextGantt.barColors = { ...storedColors, ...patch.barColors };
  }
  // 本地先合并，保证配置立即生效
  plan.value.settings = { ...(plan.value.settings || {}), gantt: nextGantt };
  if (!canEdit.value) return false;

  try {
    const res = await planApi.updatePlan(projectId.value, {
      settings: { gantt: nextGantt as Partial<PlanGanttSettings> },
      baseVersion: plan.value.version,
    });
    plan.value = res.data;
    return true;
  } catch (error: any) {
    const status = error?.response?.status;
    if (status === 409) {
      await promptConflict();
    } else if (status === 403) {
      ElMessage.warning('无权限保存甘特图设置');
    } else {
      ElMessage.error(error?.response?.data?.message || '甘特图设置保存失败');
      // 回滚本地配置，避免界面与服务端不一致
      await loadPlan();
    }
    return false;
  }
}

function handleGanttToggle(value: string | number | boolean) {
  ganttVisible.value = Boolean(value);
  persistGanttSettings({ show: Boolean(value) });
}

function handleZoomChange(value: string | number | boolean | undefined) {
  const zoom = value === 'week' || value === 'month' ? value : 'day';
  ganttZoom.value = zoom;
  persistGanttSettings({ zoom });
}

function openGanttSettings() {
  ganttSettingsDialogVisible.value = true;
}

async function handleGanttSettingsSave(next: PlanGanttSettings) {
  if (!canEdit.value) {
    ElMessage.warning('无权限编辑该项目计划');
    return;
  }
  ganttSettingsSaving.value = true;
  const ok = await persistGanttSettings(next);
  ganttSettingsSaving.value = false;
  if (!ok) return;
  ganttVisible.value = next.show !== false;
  ganttZoom.value = next.zoom;
  ganttSettingsDialogVisible.value = false;
  ElMessage.success('甘特图设置已保存');
}

// ==================== 甘特条拖拽改期 ====================
async function handleGanttDatesChange(payload: PlanGanttDateChangePayload) {
  if (!canEdit.value || !plan.value) return;
  if (payload.scheduleMode === 'auto') {
    try {
      await ElMessageBox.confirm(
        '该任务为自动排期：本次修改会保存，但后续前置任务或依赖变化时，日期将按依赖重新计算。是否继续？',
        '自动排期任务',
        { type: 'warning', confirmButtonText: '继续修改', cancelButtonText: '取消' }
      );
    } catch {
      return;
    }
  }
  await updateTask(
    payload.taskId,
    {
      startDate: payload.startDate,
      endDate: payload.endDate,
      durationDays: payload.durationDays,
    },
    '任务日期已更新'
  );
}

// ==================== 导出（Excel / 甘特图） ====================
async function handleExportCommand(command: string | number | object) {
  const value = String(command);
  if (value === 'excel') {
    await exportExcel();
    return;
  }
  if (!value.startsWith('gantt:')) return;
  const [, scopeText, scaleText] = value.split(':');
  if (scopeText !== 'view' && scopeText !== 'full') return;
  const scale: 1 | 2 = scaleText === '2' ? 2 : 1;
  await runGanttExport(scopeText, scale);
}

/** 导出 Excel：带鉴权 Blob 下载，文件名由后端 Content-Disposition 提供 */
async function exportExcel() {
  if (excelExporting.value) return;
  excelExporting.value = true;
  try {
    const fileName = await planApi.exportExcel(projectId.value);
    ElMessage.success(`已导出：${fileName}`);
  } catch (error: any) {
    ElMessage.error(error?.message || '导出失败，请稍后重试');
  } finally {
    excelExporting.value = false;
  }
}

// ==================== Excel 导入 ====================
function openImportWizard() {
  if (!canEdit.value) return;
  importWizardVisible.value = true;
}

/** 导入成功：整体刷新计划、依赖与版本号（关键路径由签名监听自动重算） */
async function handleImported(_result: PlanImportApplyResult) {
  await loadPlan();
}

/** 导入时 409 版本冲突：走统一的刷新提示 */
function handleImportConflict() {
  promptConflict();
}

// ==================== AI 生成 / 质检 ====================
function openAiPlan() {
  if (!canEdit.value || !plan.value) return;
  aiPlanVisible.value = true;
}

function openAiReview() {
  aiReviewVisible.value = true;
}

function openAiRuns() {
  aiRunsVisible.value = true;
}

/** AI 草稿应用成功：整体刷新计划与版本号（关键路径由签名监听自动重算） */
async function handleAiApplied(_result: PlanAiApplyResult) {
  await loadPlan();
}

/** AI 草稿应用 409：复用统一的刷新提示 */
function handleAiConflict() {
  promptConflict();
}

/** 质检问题定位：展开祖先、选中任务并滚动到对应行 */
function handleAiLocate(payload: { taskId: number | null; taskWbs: string | null }) {
  let task =
    payload.taskId !== null
      ? tasks.value.find((item) => item.id === payload.taskId)
      : undefined;
  if (!task && payload.taskWbs) {
    task = tasks.value.find((item) => item.wbsCode === payload.taskWbs);
  }
  if (!task) {
    ElMessage.info('未找到对应任务，可能已被删除或调整');
    return;
  }
  expandAncestors(task.id);
  selectedTaskId.value = task.id;
  selectedCell.value = null;
  nextTick(() => wbsTableRef.value?.scrollToTask(task.id));
}

// ==================== 甘特图 PNG 导出 ====================

async function runGanttExport(scope: 'view' | 'full', scale: 1 | 2) {
  if (!ganttVisible.value || !ganttRef.value) {
    ElMessage.warning('请先显示甘特图');
    return;
  }
  exporting.value = true;
  try {
    const result = await ganttRef.value.exportPng({
      scope,
      scale,
      title: exportTitle.value,
    });
    ElMessage.success(
      `PNG 已导出（${result.width}×${result.height}，有效倍率 ${result.scale.toFixed(2)}x）`
    );
  } catch (error: any) {
    ElMessage.error(error?.message || '甘特图导出失败');
  } finally {
    exporting.value = false;
  }
}

// ==================== 折叠 / 选中联动 ====================
function handleToggleCollapse(taskId: number) {
  const next = new Set(collapsedIds.value);
  if (next.has(taskId)) next.delete(taskId);
  else next.add(taskId);
  collapsedIds.value = next;
}

function taskById(taskId: number | null) {
  if (taskId === null) return null;
  return tasks.value.find((task) => task.id === taskId) || null;
}

/** 展开选中任务的全部祖先，保证表格与甘特图都能看到该行 */
function expandAncestors(taskId: number) {
  const map = new Map(tasks.value.map((task) => [task.id, task]));
  const next = new Set(collapsedIds.value);
  let parentId = map.get(taskId)?.parentId ?? null;
  let changed = false;
  while (parentId !== null) {
    if (next.delete(parentId)) changed = true;
    parentId = map.get(parentId)?.parentId ?? null;
  }
  if (changed) collapsedIds.value = next;
}

function handleGanttSelect(taskId: number) {
  expandAncestors(taskId);
  selectedTaskId.value = taskId;
  selectedCell.value = null;
  nextTick(() => wbsTableRef.value?.scrollToTask(taskId));
}

// ==================== 表格 / 甘特图纵向滚动同步 ====================
function handleTableScroll(top: number) {
  scheduleScrollSync('table', top);
}

function handleGanttScroll(top: number) {
  scheduleScrollSync('gantt', top);
}

/** rAF 合并滚动事件，程序化赋值由子组件内部抑制，避免互相触发死循环 */
function scheduleScrollSync(source: 'table' | 'gantt', top: number) {
  if (!ganttVisible.value || syncingScroll) return;
  pendingScroll = { source, top };
  if (scrollSyncRaf) return;
  scrollSyncRaf = requestAnimationFrame(() => {
    scrollSyncRaf = 0;
    const pending = pendingScroll;
    pendingScroll = null;
    if (!pending) return;
    syncingScroll = true;
    if (pending.source === 'table') ganttRef.value?.setScrollTop(pending.top);
    else wbsTableRef.value?.setScrollTop(pending.top);
    requestAnimationFrame(() => {
      syncingScroll = false;
    });
  });
}

// ==================== 左右分栏拖拽 ====================
function startResize(event: MouseEvent) {
  resizing = true;
  resizeStartX = event.clientX;
  resizeStartPct = splitPct.value;
  window.addEventListener('mousemove', onResizeMove);
  window.addEventListener('mouseup', stopResize);
}

function onResizeMove(event: MouseEvent) {
  if (!resizing) return;
  const workspace = document.querySelector('.plan-workspace') as HTMLElement | null;
  if (!workspace) return;
  const width = workspace.clientWidth || 1;
  const delta = ((event.clientX - resizeStartX) / width) * 100;
  splitPct.value = Math.min(72, Math.max(28, resizeStartPct + delta));
}

function stopResize() {
  resizing = false;
  window.removeEventListener('mousemove', onResizeMove);
  window.removeEventListener('mouseup', stopResize);
}

// ==================== 关键路径 ====================
async function loadCriticalPath() {
  if (!plan.value || !tasks.value.length) {
    criticalPath.value = {
      criticalTaskIds: [],
      criticalDependencyIds: [],
      projectDuration: 0,
      hasCycle: false,
    };
    return;
  }
  try {
    const res = await planApi.getCriticalPath(projectId.value);
    criticalPath.value = res.data || {
      criticalTaskIds: [],
      criticalDependencyIds: [],
      projectDuration: 0,
      hasCycle: false,
    };
  } catch {
    // 关键路径为增强信息，失败时静默降级（不阻塞甘特图渲染）
  }
}

function scheduleCriticalPathLoad() {
  if (criticalTimer) clearTimeout(criticalTimer);
  criticalTimer = setTimeout(() => {
    criticalTimer = null;
    loadCriticalPath();
  }, 200);
}

watch(scheduleSignature, scheduleCriticalPathLoad, { immediate: true });

// ==================== 选中 ====================
function handleSelect(task: PlanTask) {
  expandAncestors(task.id);
  selectedTaskId.value = task.id;
  if (selectedCell.value && selectedCell.value.taskId !== task.id) {
    selectedCell.value = null;
  }
}

function handleCellSelect(payload: {
  taskId: number;
  columnKey: string;
  ctrlKey?: boolean;
  shiftKey?: boolean;
}) {
  selectedTaskId.value = payload.taskId;
  expandAncestors(payload.taskId);
  const cell: CellRef = { taskId: payload.taskId, columnKey: payload.columnKey };

  // Shift：从主选中单元格到当前单元格的矩形区域
  if (payload.shiftKey && selectedCell.value) {
    selectedCells.value = buildCellRange(selectedCell.value, cell);
    return;
  }
  // Ctrl/Cmd：追加或取消单个单元格
  if (payload.ctrlKey) {
    const exists = selectedCells.value.some(
      (item) => item.taskId === cell.taskId && item.columnKey === cell.columnKey
    );
    const next = exists
      ? selectedCells.value.filter(
          (item) => !(item.taskId === cell.taskId && item.columnKey === cell.columnKey)
        )
      : [...selectedCells.value, cell];
    selectedCells.value = next;
    selectedCell.value = next[next.length - 1] ?? null;
    return;
  }

  selectedCells.value = [cell];
  selectedCell.value = cell;
}

/** 计算两个单元格之间的矩形区域（按可见行与可见列） */
function buildCellRange(anchor: CellRef, target: CellRef): CellRef[] {
  const columnKeys = visibleColumns.value.map((col) => col.columnKey);
  const taskIds = visibleTasks.value.map((task) => task.id);
  const rowStart = taskIds.indexOf(anchor.taskId);
  const rowEnd = taskIds.indexOf(target.taskId);
  const colStart = columnKeys.indexOf(anchor.columnKey);
  const colEnd = columnKeys.indexOf(target.columnKey);
  if ([rowStart, rowEnd, colStart, colEnd].some((index) => index < 0)) return [target];

  const result: CellRef[] = [];
  for (let row = Math.min(rowStart, rowEnd); row <= Math.max(rowStart, rowEnd); row++) {
    for (let col = Math.min(colStart, colEnd); col <= Math.max(colStart, colEnd); col++) {
      result.push({ taskId: taskIds[row], columnKey: columnKeys[col] });
    }
  }
  return result;
}

// ==================== 行内字段更新 ====================
async function updateTask(
  taskId: number,
  patch: Record<string, unknown>,
  message = '已保存'
): Promise<boolean> {
  if (!canEdit.value || !plan.value) return false;
  return runMutation(
    () =>
      planApi.updateTask(projectId.value, taskId, {
        ...patch,
        baseVersion: plan.value!.version,
      }),
    message
  );
}

function handleTaskUpdate(payload: TaskPatchEvent) {
  updateTask(payload.taskId, payload.patch);
}

// ==================== 单元格/行样式 ====================
const FONT_FAMILIES = [
  { label: '微软雅黑', value: 'Microsoft YaHei' },
  { label: '宋体', value: 'SimSun' },
  { label: '黑体', value: 'SimHei' },
  { label: '楷体', value: 'KaiTi' },
  { label: '仿宋', value: 'FangSong' },
  { label: 'Arial', value: 'Arial' },
  { label: 'Calibri', value: 'Calibri' },
  { label: 'Times New Roman', value: 'Times New Roman' },
];
const FONT_SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 22, 24, 28, 32, 36, 48];

interface StyleDraft {
  fontFamily?: string;
  fontSize?: number | null;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  align?: 'left' | 'center' | 'right';
  wrap?: boolean;
  color?: string | null;
  background?: string | null;
}

const styleDialogVisible = ref(false);
const styleDraft = ref<StyleDraft>({});

/** 样式主键：单元格模式取主选中列，整行模式固定 __row__ */
const activeStyleKey = computed(() =>
  styleTarget.value === 'cell' ? selectedCell.value?.columnKey || null : '__row__'
);

/** 当前样式参照任务（多选时取主选中单元格所在任务） */
const styleAnchorTask = computed(() => {
  const cell = selectedCell.value;
  if (cell) return tasks.value.find((task) => task.id === cell.taskId) || null;
  return selectedTask.value;
});

const hasStyleTarget = computed(() => {
  if (styleTarget.value === 'row') {
    return selectedCells.value.length > 0 || !!selectedTask.value;
  }
  return selectedCells.value.length > 0;
});

const currentStyle = computed<PlanCellStyle>(() => {
  const task = styleAnchorTask.value;
  const key = activeStyleKey.value;
  if (!task || !key) return {};
  const map = (task.cellStyles || {}) as Record<string, PlanCellStyle>;
  return { ...(map.__row__ || {}), ...(map[key] || {}) };
});

const currentTextColor = computed<string | null>(() => currentStyle.value.color || null);
const currentBackground = computed<string | null>(() => currentStyle.value.background || null);
const currentBold = computed(() => !!currentStyle.value.bold);
const currentItalic = computed(() => !!currentStyle.value.italic);
const currentUnderline = computed(() => !!currentStyle.value.underline);
const currentStrike = computed(() => !!currentStyle.value.strike);
const currentFontFamily = computed<string>(() => currentStyle.value.fontFamily || '');
const currentFontSize = computed<number | null>(() => currentStyle.value.fontSize ?? null);
const currentAlign = computed(() => currentStyle.value.align || 'left');
const currentWrap = computed(() => !!currentStyle.value.wrap);

/** 本次样式操作的目标（单元格多选 / 整行多行） */
function getStyleTargets(): { taskId: number; key: string }[] {
  if (styleTarget.value === 'row') {
    const taskIds = selectedCells.value.length
      ? [...new Set(selectedCells.value.map((cell) => cell.taskId))]
      : selectedTask.value
        ? [selectedTask.value.id]
        : [];
    return taskIds.map((taskId) => ({ taskId, key: '__row__' }));
  }
  return selectedCells.value.map((cell) => ({
    taskId: cell.taskId,
    key: cell.columnKey,
  }));
}

/** 按任务批量写入样式（逐任务提交，沿用服务端版本号递增） */
async function mutateStyles(
  mutate: (style: Record<string, unknown>) => void,
  successMessage: string
): Promise<void> {
  if (!canEdit.value) {
    ElMessage.warning('无权限编辑该项目计划');
    return;
  }
  const targets = getStyleTargets();
  if (!targets.length) {
    ElMessage.warning(
      styleTarget.value === 'cell' ? '请先选择单元格（Ctrl/Shift 可多选）' : '请先选择一个任务行'
    );
    return;
  }

  const byTask = new Map<number, string[]>();
  for (const target of targets) {
    const keys = byTask.get(target.taskId);
    if (keys) keys.push(target.key);
    else byTask.set(target.taskId, [target.key]);
  }

  for (const [taskId, keys] of byTask) {
    const task = tasks.value.find((item) => item.id === taskId);
    if (!task) continue;
    const map = { ...((task.cellStyles || {}) as Record<string, PlanCellStyle>) };
    for (const key of keys) {
      const next: Record<string, unknown> = { ...(map[key] || {}) };
      mutate(next);
      if (Object.keys(next).length) map[key] = next as PlanCellStyle;
      else delete map[key];
    }
    const ok = await updateTask(taskId, { cellStyles: map }, '');
    if (!ok) return;
  }
  ElMessage.success(successMessage);
}

function applyStylePatch(patch: Record<string, unknown>) {
  mutateStyles((style) => {
    for (const [name, value] of Object.entries(patch)) {
      if (value === null || value === undefined || value === '') delete style[name];
      else style[name] = value;
    }
  }, '样式已应用');
}

function onTextColorChange(value: string | null) {
  applyStylePatch({ color: value || null });
}

function onBackgroundColorChange(value: string | null) {
  applyStylePatch({ background: value || null });
}

function onFontFamilyChange(value: string | null | undefined) {
  applyStylePatch({ fontFamily: value || null });
}

function onFontSizeChange(value: number | null | undefined) {
  applyStylePatch({ fontSize: value ?? null });
}

function toggleBold() {
  applyStylePatch({ bold: !currentBold.value });
}

function toggleItalic() {
  applyStylePatch({ italic: !currentItalic.value });
}

function toggleUnderline() {
  applyStylePatch({ underline: !currentUnderline.value });
}

function toggleStrike() {
  applyStylePatch({ strike: !currentStrike.value });
}

function toggleWrap() {
  applyStylePatch({ wrap: !currentWrap.value });
}

function setAlign(align: 'left' | 'center' | 'right') {
  applyStylePatch({ align });
}

/** 打开完整样式面板（右键“字体/字号/颜色…”） */
function openStyleDialog() {
  if (!hasStyleTarget.value) {
    ElMessage.warning(
      styleTarget.value === 'cell' ? '请先选择单元格（Ctrl/Shift 可多选）' : '请先选择一个任务行'
    );
    return;
  }
  const style = currentStyle.value;
  styleDraft.value = {
    fontFamily: style.fontFamily || '',
    fontSize: style.fontSize ?? null,
    bold: !!style.bold,
    italic: !!style.italic,
    underline: !!style.underline,
    strike: !!style.strike,
    align: style.align || 'left',
    wrap: !!style.wrap,
    color: style.color || null,
    background: style.background || null,
  };
  styleDialogVisible.value = true;
}

function applyStyleDraft() {
  const draft = styleDraft.value;
  styleDialogVisible.value = false;
  applyStylePatch({
    fontFamily: draft.fontFamily || null,
    fontSize: draft.fontSize ?? null,
    bold: draft.bold ? true : null,
    italic: draft.italic ? true : null,
    underline: draft.underline ? true : null,
    strike: draft.strike ? true : null,
    align: draft.align || null,
    wrap: draft.wrap ? true : null,
    color: draft.color || null,
    background: draft.background || null,
  });
}

function clearStyle() {
  mutateStyles((style) => {
    for (const key of Object.keys(style)) delete style[key];
  }, '已清除格式');
}

// ==================== 新增/插入/删除 ====================
async function askTaskName(title: string) {
  try {
    const { value } = await ElMessageBox.prompt('请输入任务名称', title, {
      inputValue: '新任务',
      confirmButtonText: '创建',
      cancelButtonText: '取消',
      inputValidator: (input: string) => !!String(input || '').trim() || '任务名称不能为空',
    });
    return String(value || '').trim();
  } catch {
    return null;
  }
}

function baseCreatePayload(name: string, parentId: number | null) {
  const start = plan.value?.startDate || null;
  return {
    name,
    parentId,
    taskType: 'task',
    startDate: start,
    endDate: start,
    durationDays: 1,
    progress: 0,
    priority: 'normal',
    scheduleMode: 'auto',
  };
}

async function createTask(payload: Record<string, unknown>) {
  if (!plan.value) return;
  let newTaskId: number | null = null;
  const ok = await runMutation(async () => {
    const res = await planApi.createTask(projectId.value, {
      ...(payload as any),
      baseVersion: plan.value!.version,
    });
    newTaskId = res.data.task?.id ?? null;
    return res;
  }, '任务已创建');
  if (ok && newTaskId !== null) {
    selectedTaskId.value = newTaskId;
    selectedCell.value = null;
  }
}

async function addTask() {
  if (!canEdit.value) return;
  const name = await askTaskName('添加任务');
  if (!name) return;
  const current = selectedTask.value;
  const parentId = current ? current.parentId : null;
  const payload = baseCreatePayload(name, parentId);
  await createTask(current ? { ...payload, afterTaskId: current.id } : payload);
}

async function addSubtask() {
  if (!canEdit.value) return;
  const current = selectedTask.value;
  if (!current) {
    ElMessage.warning('请先选择父任务');
    return;
  }
  const name = await askTaskName('添加子任务');
  if (!name) return;
  await createTask(baseCreatePayload(name, current.id));
}

async function handleInsertCommand(command: string | number | object) {
  if (!canEdit.value) return;
  const current = selectedTask.value;
  if (!current) {
    ElMessage.warning('请先选择参考任务');
    return;
  }
  const name = await askTaskName(command === 'above' ? '在上方插入任务' : '在下方插入任务');
  if (!name) return;
  const payload = baseCreatePayload(name, current.parentId);
  await createTask(
    command === 'above'
      ? { ...payload, beforeTaskId: current.id }
      : { ...payload, afterTaskId: current.id }
  );
}

function descendantsCount(taskId: number) {
  const children = new Map<number | null, number[]>();
  for (const task of tasks.value) {
    const bucket = children.get(task.parentId);
    if (bucket) bucket.push(task.id);
    else children.set(task.parentId, [task.id]);
  }
  let count = 0;
  const stack = [...(children.get(taskId) || [])];
  while (stack.length) {
    const id = stack.pop() as number;
    count += 1;
    stack.push(...(children.get(id) || []));
  }
  return count;
}

async function deleteTask() {
  if (!canEdit.value || !plan.value) return;
  const task = selectedTask.value;
  if (!task) return;
  const childCount = descendantsCount(task.id);
  const tip = childCount
    ? `将同时删除其 ${childCount} 个子任务，删除后不可恢复。`
    : '删除后不可恢复。';
  try {
    await ElMessageBox.confirm(`确定删除任务「${task.name}」？${tip}`, '删除任务', {
      type: 'warning',
      confirmButtonText: '删除',
      cancelButtonText: '取消',
    });
  } catch {
    return;
  }
  const parentId = task.parentId;
  const ok = await runMutation(
    () => planApi.deleteTask(projectId.value, task.id, plan.value!.version),
    '任务已删除'
  );
  if (ok) {
    selectedTaskId.value = parentId;
    selectedCell.value = null;
  }
}

// ==================== 升级/降级与拖拽 ====================
function previousSibling(task: PlanTask) {
  const siblings = tasks.value
    .filter((t) => t.parentId === task.parentId)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
  const index = siblings.findIndex((t) => t.id === task.id);
  return index > 0 ? siblings[index - 1] : null;
}

async function moveTask(
  taskId: number,
  parentId: number | null,
  beforeTaskId?: number,
  afterTaskId?: number
) {
  if (!canEdit.value || !plan.value) return;
  await runMutation(
    () =>
      planApi.moveTask(projectId.value, taskId, {
        parentId,
        beforeTaskId,
        afterTaskId,
        baseVersion: plan.value!.version,
      }),
    '层级已调整'
  );
}

async function indentTask() {
  const task = selectedTask.value;
  if (!task) return;
  const previous = previousSibling(task);
  if (!previous) {
    ElMessage.warning('已经是同级第一个任务，无法降级');
    return;
  }
  await moveTask(task.id, previous.id);
}

async function outdentTask() {
  const task = selectedTask.value;
  if (!task) return;
  if (task.parentId === null) {
    ElMessage.warning('已经是顶层任务，无法升级');
    return;
  }
  const parent = taskById(task.parentId);
  if (!parent) return;
  await moveTask(task.id, parent.parentId, undefined, parent.id);
}

function handleMoveTask(payload: MoveEvent) {
  moveTask(payload.taskId, payload.parentId, payload.beforeTaskId, payload.afterTaskId);
}

function handleContextAction(payload: { action: string; task: PlanTask; columnKey?: string }) {
  selectedTaskId.value = payload.task.id;
  // 样式操作沿用当前单元格/多选选择；整行右键时收敛到该行
  if (payload.action.startsWith('style-')) {
    if (!payload.columnKey) selectedCell.value = null;
    handleStyleContextAction(payload.action);
    return;
  }
  selectedCell.value = null;
  switch (payload.action) {
    case 'add-task':
      addTask();
      break;
    case 'add-subtask':
      addSubtask();
      break;
    case 'insert-above':
      handleInsertCommand('above');
      break;
    case 'insert-below':
      handleInsertCommand('below');
      break;
    case 'add-predecessor':
      openDependencyDialog(payload.task.id, 'predecessor');
      break;
    case 'add-successor':
      openDependencyDialog(payload.task.id, 'successor');
      break;
    case 'indent':
      indentTask();
      break;
    case 'outdent':
      outdentTask();
      break;
    case 'toggle-milestone': {
      const patch: Record<string, unknown> = {
        taskType: payload.task.taskType === 'milestone' ? 'task' : 'milestone',
      };
      if (payload.task.taskType === 'milestone') patch.durationDays = 1;
      updateTask(payload.task.id, patch, '任务类型已更新');
      break;
    }
    case 'delete':
      deleteTask();
      break;
    default:
      break;
  }
}

/** 右键菜单中的样式操作（作用于当前单元格选择 / 整行） */
function handleStyleContextAction(action: string) {
  switch (action) {
    case 'style-bold':
      toggleBold();
      break;
    case 'style-italic':
      toggleItalic();
      break;
    case 'style-underline':
      toggleUnderline();
      break;
    case 'style-strike':
      toggleStrike();
      break;
    case 'style-wrap':
      toggleWrap();
      break;
    case 'style-align-left':
      setAlign('left');
      break;
    case 'style-align-center':
      setAlign('center');
      break;
    case 'style-align-right':
      setAlign('right');
      break;
    case 'style-more':
      openStyleDialog();
      break;
    case 'style-clear':
      clearStyle();
      break;
    default:
      break;
  }
}

// ==================== 计划信息保存 ====================
function beginHeaderEdit() {
  if (!plan.value) return;
  headerName.value = plan.value.name;
  headerStart.value = plan.value.startDate || '';
  headerEnd.value = plan.value.endDate || '';
  headerEditing.value = true;
}

function cancelHeaderEdit() {
  if (!plan.value) return;
  headerName.value = plan.value.name;
  headerStart.value = plan.value.startDate || '';
  headerEnd.value = plan.value.endDate || '';
  headerEditing.value = false;
}

async function saveHeader() {
  if (!plan.value) return;
  const name = headerName.value.trim();
  if (!name) {
    ElMessage.warning('计划名称不能为空');
    return;
  }
  if (headerStart.value && headerEnd.value && headerStart.value > headerEnd.value) {
    ElMessage.warning('开始日期不能晚于结束日期');
    return;
  }

  saving.value = true;
  try {
    const res = await planApi.updatePlan(projectId.value, {
      name,
      startDate: headerStart.value || undefined,
      endDate: headerEnd.value || undefined,
      baseVersion: plan.value.version,
    });
    plan.value = res.data;
    headerEditing.value = false;
    ElMessage.success('计划信息已保存');
  } catch (error: any) {
    const status = error?.response?.status;
    if (status === 409) {
      await promptConflict();
    } else if (status === 403) {
      ElMessage.warning('无权限编辑该项目计划');
    }
  } finally {
    saving.value = false;
  }
}

// ==================== 列管理 ====================
function openColumnManager() {
  if (!canEdit.value) return;
  columnDialogVisible.value = true;
}

function handleColumnsSaved(payload: { version: number; columns: PlanColumn[] }) {
  columns.value = payload.columns;
  if (plan.value) plan.value.version = payload.version;
}

function handleColumnConflict() {
  columnDialogVisible.value = false;
  promptConflict();
}

// ==================== 项目名称（导出标题用） ====================
async function loadProjectName() {
  try {
    const res = await projectApi.list();
    const project = (res.data || []).find((item) => item.id === projectId.value);
    if (project) projectName.value = project.name;
  } catch {
    // 导出标题缺少项目名时回退为项目 ID
  }
}

onMounted(() => {
  loadPlan();
  loadProjectName();
});

onUnmounted(() => {
  if (criticalTimer) clearTimeout(criticalTimer);
  if (scrollSyncRaf) cancelAnimationFrame(scrollSyncRaf);
  stopResize();
});
</script>

<style scoped>
.plan-editor {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

/* 顶部 */
.plan-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
}

.plan-header-left {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  min-width: 0;
}

.back-btn {
  color: var(--text-secondary);
  font-size: 13px;
  margin-top: 4px;
  flex-shrink: 0;
}

.plan-title-wrap {
  min-width: 0;
}

.plan-title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 20px;
  font-weight: 600;
  color: var(--text-primary);
  line-height: 1.4;
  min-height: 32px;
}

.name-editor {
  width: 320px;
  max-width: 60vw;
}

.edit-btn {
  color: var(--text-secondary);
}

.plan-sub {
  font-size: 12px;
  color: var(--text-secondary);
  margin-top: 2px;
}

.plan-dates {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  padding: 6px 10px;
  background: var(--bg-card);
  border: 1px solid var(--border-lighter);
  border-radius: var(--radius-lg);
}

.date-label {
  font-size: 12px;
  color: var(--text-secondary);
}

.date-value {
  font-size: 13px;
  color: var(--text-regular);
}

.date-sep {
  font-size: 12px;
  color: var(--text-placeholder);
  margin: 0 2px;
}

.date-picker {
  width: 150px;
}

/* 工具栏 */
.plan-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding: 8px 12px;
  background: var(--bg-card);
  border: 1px solid var(--border-lighter);
  border-radius: var(--radius-lg);
}

.toolbar-left {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.toolbar-left :deep(.el-divider--vertical) {
  margin: 0 2px;
}

.gantt-toggle {
  display: flex;
  align-items: center;
  gap: 8px;
}

.toolbar-label {
  font-size: 12px;
  color: var(--text-secondary);
}

.style-font {
  width: 118px;
}

.style-size {
  width: 78px;
}

.style-u {
  text-decoration: underline;
}

.style-s {
  text-decoration: line-through;
}

.insert-btn {
  display: inline-flex;
  align-items: center;
  gap: 2px;
}

.toggle-text {
  font-size: 13px;
  color: var(--text-regular);
}

.toolbar-right {
  font-size: 12px;
  color: var(--text-secondary);
}

.version-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.version-badge {
  margin-left: 2px;
  height: 18px;
  line-height: 16px;
  padding: 0 6px;
  font-size: 11px;
}

/* 排期冲突告警 */
.schedule-warning {
  margin: 0;
}

.schedule-warning :deep(.el-alert__content) {
  width: 100%;
}

.warning-list {
  margin: 4px 0 0;
  padding-left: 18px;
  font-size: 12px;
  line-height: 1.7;
}

.warning-more {
  font-size: 12px;
  margin-top: 2px;
  opacity: 0.85;
}

/* 主体 */
.plan-body {
  display: flex;
  align-items: stretch;
  gap: 14px;
  min-height: 400px;
  /* 表格与甘特图共用同一滚动视口高度 */
  --plan-grid-height: calc(100vh - 380px);
}

.plan-workspace {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: stretch;
}

.pane-table {
  min-width: 0;
  overflow: hidden;
}

.pane-gantt {
  flex: 1 1 auto;
  min-width: 0;
}

.pane-resizer {
  flex: 0 0 8px;
  width: 8px;
  margin: 0 2px;
  cursor: col-resize;
  border-radius: var(--radius-sm);
  background: linear-gradient(
    to right,
    transparent 3px,
    var(--border-color) 3px,
    var(--border-color) 5px,
    transparent 5px
  );
}

.pane-resizer:hover {
  background: linear-gradient(
    to right,
    transparent 3px,
    var(--primary-color) 3px,
    var(--primary-color) 5px,
    transparent 5px
  );
}

.plan-right {
  width: 340px;
  flex-shrink: 0;
  align-self: stretch;
}

.task-filter {
  width: 160px;
}

@media (max-width: 1100px) {
  .plan-body {
    flex-direction: column;
  }

  .plan-right {
    width: 100%;
  }
}
</style>
