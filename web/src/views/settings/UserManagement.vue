<template>
  <div class="page-container">
    <div class="page-header">
      <div class="page-title">用户管理</div>
      <div class="page-desc">管理系统用户的全局角色（项目总监/系统管理员可见）</div>
    </div>

    <el-card shadow="never" class="filter-card">
      <div class="filter-bar">
        <el-input
          v-model="keyword"
          placeholder="搜索用户名/姓名/邮箱"
          clearable
          style="width: 260px"
          @keyup.enter="loadUsers"
          @clear="loadUsers"
        >
          <template #prefix><el-icon><Search /></el-icon></template>
        </el-input>
        <el-button type="primary" @click="loadUsers">查询</el-button>
        <el-button type="success" @click="openCreateDialog">新增用户</el-button>
      </div>
    </el-card>

    <el-card shadow="never" v-loading="loading">
      <el-table v-if="!isMobile" :data="users" stripe>
        <el-table-column prop="id" label="ID" width="60" />
        <el-table-column prop="display_name" label="姓名" width="120" />
        <el-table-column prop="username" label="用户名" width="120" />
        <el-table-column prop="email" label="邮箱" min-width="160" />
        <el-table-column label="全局角色" width="150">
          <template #default="{ row }">
            <el-select
              :model-value="row.role"
              size="small"
              :disabled="row.id === userStore.user?.id"
              @change="(val: string) => handleRoleChange(row, val)"
            >
              <el-option label="项目总监" value="director" />
              <el-option label="系统管理员" value="admin" />
              <el-option label="项目经理" value="manager" />
              <el-option label="小组长" value="leader" />
              <el-option label="成员" value="member" />
            </el-select>
          </template>
        </el-table-column>
        <el-table-column label="项目参与" min-width="220">
          <template #default="{ row }">
            <template v-if="row.memberships?.length">
              <el-tag
                v-for="m in row.memberships"
                :key="m.projectId"
                size="small"
                effect="plain"
                class="member-tag"
              >
                {{ m.projectName }}·{{ roleLabel(m.projectRole) }}
              </el-tag>
            </template>
            <span v-else class="text-muted">暂未参与项目</span>
          </template>
        </el-table-column>
        <el-table-column label="注册时间" width="160">
          <template #default="{ row }">{{ formatTime(row.created_at) }}</template>
        </el-table-column>
      </el-table>

      <!-- 移动端卡片 -->
      <div v-else class="mobile-user-list">
        <div v-for="u in users" :key="u.id" class="mobile-user-item item-card">
          <div class="user-top">
            <span class="user-name">{{ u.display_name }}</span>
            <el-select
              :model-value="u.role"
              size="small"
              style="width: 120px"
              :disabled="u.id === userStore.user?.id"
              @change="(val: string) => handleRoleChange(u, val)"
            >
              <el-option label="项目总监" value="director" />
              <el-option label="系统管理员" value="admin" />
              <el-option label="项目经理" value="manager" />
              <el-option label="小组长" value="leader" />
              <el-option label="成员" value="member" />
            </el-select>
          </div>
          <div class="user-sub">{{ u.username }} · {{ u.email }}</div>
          <div class="user-members" v-if="u.memberships?.length">
            <el-tag v-for="m in u.memberships" :key="m.projectId" size="small" effect="plain" class="member-tag">
              {{ m.projectName }}·{{ roleLabel(m.projectRole) }}
            </el-tag>
          </div>
        </div>
      </div>
    </el-card>

    <!-- 新增用户弹窗 -->
    <el-dialog v-model="createVisible" title="新增用户" width="460px" :close-on-click-modal="false">
      <el-form label-width="90px">
        <el-form-item label="用户名" required>
          <el-input v-model="createForm.username" placeholder="工号，如 e0075451" maxlength="32" />
        </el-form-item>
        <el-form-item label="姓名" required>
          <el-input v-model="createForm.displayName" placeholder="真实姓名" maxlength="32" />
        </el-form-item>
        <el-form-item label="初始密码" required>
          <el-input v-model="createForm.password" show-password placeholder="至少12位，含大小写/数字/符号">
            <template #append>
              <el-button @click="genPassword">按规则生成</el-button>
            </template>
          </el-input>
        </el-form-item>
        <el-form-item label="全局角色">
          <el-select v-model="createForm.role" style="width: 100%">
            <el-option label="成员" value="member" />
            <el-option label="项目总监" value="director" />
            <el-option label="系统管理员" value="admin" />
          </el-select>
        </el-form-item>
        <el-form-item label="加入项目">
          <el-select v-model="createForm.projectId" clearable placeholder="可选，暂不加入" style="width: 100%">
            <el-option v-for="p in projects" :key="p.id" :label="p.name" :value="p.id" />
          </el-select>
        </el-form-item>
        <el-form-item v-if="createForm.projectId" label="项目角色">
          <el-select v-model="createForm.projectRole" style="width: 100%">
            <el-option label="成员" value="member" />
            <el-option label="小组长" value="leader" />
            <el-option label="项目经理" value="manager" />
          </el-select>
        </el-form-item>
      </el-form>
      <el-alert type="info" :closable="false" show-icon
        title="请把用户名和初始密码线下告知本人，并提醒首次登录后到「个人设置」修改密码。" />
      <template #footer>
        <el-button @click="createVisible = false">取消</el-button>
        <el-button type="primary" :loading="creating" @click="handleCreate">开通</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { userApi, projectApi } from '../../api';
import { useUserStore } from '../../stores/user';
import { useAppStore } from '../../stores/app';

const userStore = useUserStore();
const appStore = useAppStore();
const isMobile = computed(() => appStore.isMobile);

const users = ref<any[]>([]);
const keyword = ref('');
const loading = ref(false);

function roleLabel(role: string) {
  const map: Record<string, string> = { manager: '经理', leader: '组长', member: '成员' };
  return map[role] || role;
}

function formatTime(t: string) {
  return new Date(t).toLocaleString('zh-CN', { hour12: false });
}

async function loadUsers() {
  loading.value = true;
  try {
    const res = await userApi.list(keyword.value || undefined);
    users.value = res.data || [];
  } finally {
    loading.value = false;
  }
}

async function handleRoleChange(user: any, newRole: string) {
  await ElMessageBox.confirm(
    `确定将「${user.display_name}」的全局角色修改为「${roleLabel(newRole) || newRole}」吗？`,
    '角色变更',
    { type: 'warning' }
  );
  await userApi.updateRole(user.id, newRole);
  ElMessage.success('角色已更新');
  loadUsers();
}

// ===== 新增用户 =====
const createVisible = ref(false);
const creating = ref(false);
const projects = ref<any[]>([]);
const createForm = reactive({
  username: '',
  displayName: '',
  password: '',
  role: 'member',
  projectId: undefined as number | undefined,
  projectRole: 'member',
});

async function openCreateDialog() {
  createForm.username = '';
  createForm.displayName = '';
  createForm.password = '';
  createForm.role = 'member';
  createForm.projectId = undefined;
  createForm.projectRole = 'member';
  createVisible.value = true;
  if (!projects.value.length) {
    try {
      const res = await projectApi.list();
      projects.value = res.data || [];
    } catch { /* 项目列表加载失败不阻断开户 */ }
  }
}

/** 按部门约定规则生成初始密码：PmAgent + 用户名后四位 + 135!#% */
function genPassword() {
  const suffix = createForm.username.trim().slice(-4);
  if (suffix.length < 4) {
    ElMessage.warning('请先填写用户名（至少4位）');
    return;
  }
  createForm.password = `PmAgent${suffix}135!#%`;
}

async function handleCreate() {
  if (!createForm.username.trim() || !createForm.displayName.trim() || !createForm.password) {
    ElMessage.warning('请填写用户名、姓名和初始密码');
    return;
  }
  creating.value = true;
  try {
    await userApi.create({
      username: createForm.username.trim(),
      displayName: createForm.displayName.trim(),
      password: createForm.password,
      role: createForm.role,
      projectId: createForm.projectId,
      projectRole: createForm.projectId ? createForm.projectRole : undefined,
    });
    ElMessage.success(`账号「${createForm.displayName.trim()}」已开通`);
    createVisible.value = false;
    loadUsers();
  } finally {
    creating.value = false;
  }
}

onMounted(loadUsers);
</script>

<style scoped>
.filter-bar {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
}

.member-tag {
  margin: 2px 4px 2px 0;
}

/* 移动端 */
.mobile-user-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.user-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 6px;
}

.user-name {
  font-size: 15px;
  font-weight: 600;
  color: var(--text-primary);
}

.user-sub {
  font-size: 12px;
  color: var(--text-secondary);
  margin-bottom: 6px;
}

.user-members {
  display: flex;
  flex-wrap: wrap;
}
</style>
