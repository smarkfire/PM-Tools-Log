<template>
  <div class="page-container">
    <div class="page-header">
      <div class="page-title">项目计划</div>
      <div class="page-desc">查看您参与项目的计划（WBS 任务、起止时间与进度）</div>
    </div>

    <el-card shadow="never" v-loading="loading">
      <el-table
        v-if="projects.length"
        :data="projects"
        row-key="id"
        class="plan-table"
        @row-click="openPlan"
      >
        <el-table-column label="项目" min-width="220">
          <template #default="{ row }">
            <div class="project-cell">
              <div class="project-name">{{ row.name }}</div>
              <div class="project-desc">{{ row.description || '暂无描述' }}</div>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="计划状态" width="180">
          <template #default="{ row }">
            <template v-if="planStatus[row.id]">
              <el-tag
                v-if="planStatus[row.id].taskCount > 0"
                type="success"
                size="small"
                effect="light"
              >
                已有计划 · {{ planStatus[row.id].taskCount }} 项任务
              </el-tag>
              <el-tag v-else type="info" size="small" effect="plain">空计划</el-tag>
            </template>
            <span v-else class="text-muted">—</span>
          </template>
        </el-table-column>
        <el-table-column label="计划名称" min-width="160" show-overflow-tooltip>
          <template #default="{ row }">
            {{ planStatus[row.id]?.planName || '—' }}
          </template>
        </el-table-column>
        <el-table-column label="项目周期" width="200">
          <template #default="{ row }">
            {{ formatRange(row.start_date, row.end_date) }}
          </template>
        </el-table-column>
        <el-table-column label="我的角色" width="110">
          <template #default="{ row }">
            <el-tag v-if="row.myRole" size="small" effect="plain">{{ roleLabel(row.myRole) }}</el-tag>
            <span v-else class="text-muted">—</span>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="100" align="right">
          <template #default="{ row }">
            <el-button link type="primary" size="small" @click.stop="openPlan(row)">
              进入计划
            </el-button>
          </template>
        </el-table-column>
      </el-table>

      <el-empty v-else-if="!loading" description="暂无可访问的项目" />
    </el-card>
  </div>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import { planApi, projectApi } from '../../api';
import type { Project } from '../../types';

const router = useRouter();

const projects = ref<Project[]>([]);
const loading = ref(false);

interface PlanStatus {
  planName: string;
  taskCount: number;
}

/** 每个项目的计划状态（无权限或加载失败时不展示） */
const planStatus = reactive<Record<number, PlanStatus>>({});

function roleLabel(role: string) {
  const map: Record<string, string> = { manager: '项目经理', leader: '小组长', member: '成员' };
  return map[role] || role;
}

function formatRange(start: string | null, end: string | null) {
  if (!start && !end) return '—';
  return `${start || '—'} 至 ${end || '—'}`;
}

function openPlan(project: Project) {
  router.push(`/plans/${project.id}`);
}

/** 拉取各项目的计划概况（后端不存在时会按需创建空计划） */
async function loadPlanStatus() {
  const results = await Promise.all(
    projects.value.map(async (project) => {
      try {
        const res = await planApi.getPlan(project.id);
        return {
          id: project.id,
          status: {
            planName: res.data.plan.name,
            taskCount: res.data.tasks.length,
          } as PlanStatus,
        };
      } catch {
        return { id: project.id, status: null };
      }
    })
  );
  for (const item of results) {
    if (item.status) planStatus[item.id] = item.status;
  }
}

async function loadData() {
  loading.value = true;
  try {
    const res = await projectApi.list();
    projects.value = res.data || [];
    await loadPlanStatus();
  } finally {
    loading.value = false;
  }
}

onMounted(loadData);
</script>

<style scoped>
.plan-table :deep(.el-table__row) {
  cursor: pointer;
}

.project-name {
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary);
}

.project-desc {
  font-size: 12px;
  color: var(--text-secondary);
  margin-top: 2px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.text-muted {
  color: var(--text-placeholder);
}
</style>
