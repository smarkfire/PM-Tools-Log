<template>
  <div class="sidebar-content">
    <div class="logo-area" @click="$router.push('/dashboard')">
      <div class="logo-mark">
        <LogoMark :size="20" color="#fff" />
      </div>
      <span v-if="!collapsed" class="logo-text">MateLog 脉络</span>
    </div>

    <el-menu
      ref="menuRef"
      :default-active="activeMenu"
      :default-openeds="defaultOpeneds"
      :collapse="collapsed"
      background-color="transparent"
      text-color="#98a2b3"
      active-text-color="#ffffff"
      router
      unique-opened
      class="sidebar-menu"
      :collapse-transition="false"
    >
      <!-- 第一组：工作 -->
      <el-sub-menu index="group-work">
        <template #title>
          <el-icon><Briefcase /></el-icon>
          <span>工作</span>
        </template>
        <el-menu-item v-if="menus.dashboard !== false" index="/dashboard">
          <el-icon><Odometer /></el-icon>
          <template #title>工作台</template>
        </el-menu-item>

        <el-menu-item v-if="menus.projects" index="/projects">
          <el-icon><Folder /></el-icon>
          <template #title>项目管理</template>
        </el-menu-item>

        <el-menu-item v-if="menus.plans !== false" index="/plans">
          <el-icon><Calendar /></el-icon>
          <template #title>项目计划</template>
        </el-menu-item>

        <el-menu-item v-if="menus.logsAll && canViewTeamLogs" index="/logs/all">
          <el-icon><Files /></el-icon>
          <template #title>团队日志</template>
        </el-menu-item>

        <el-menu-item v-if="menus.reports" index="/reports">
          <el-icon><DataAnalysis /></el-icon>
          <template #title>报告中心</template>
        </el-menu-item>

        <el-menu-item v-if="menus.chat" index="/chat">
          <el-icon><ChatDotRound /></el-icon>
          <template #title>AI助手</template>
        </el-menu-item>
      </el-sub-menu>

      <!-- 第二组：协同 -->
      <el-sub-menu index="group-collab">
        <template #title>
          <el-icon><Connection /></el-icon>
          <span>协同</span>
        </template>

        <el-menu-item v-if="menus.logsWrite" index="/logs/write">
          <el-icon><EditPen /></el-icon>
          <template #title>填写日志</template>
        </el-menu-item>

        <el-menu-item v-if="menus.logsWriteV2 !== false" index="/logs/write-v2">
          <el-icon><MagicStick /></el-icon>
          <template #title>日志填写Agent</template>
        </el-menu-item>

        <el-menu-item v-if="menus.logs" index="/logs">
          <el-icon><Document /></el-icon>
          <template #title>我的日志</template>
        </el-menu-item>

        <el-menu-item v-if="menus.todoHistory !== false" index="/todos">
          <el-icon><List /></el-icon>
          <template #title>历史待办</template>
        </el-menu-item>

        <el-menu-item v-if="menus.inbox !== false" index="/inbox">
          <el-icon><Bell /></el-icon>
          <template #title>
            <span class="menu-title-with-badge">
              收件箱
              <el-badge v-if="unreadCount > 0" :value="unreadCount" :max="99" class="menu-badge" />
            </span>
          </template>
        </el-menu-item>

        <el-menu-item v-if="menus.approvals !== false" index="/approvals">
          <el-icon><Checked /></el-icon>
          <template #title>审批中心</template>
        </el-menu-item>

        <el-menu-item v-if="menus.feedback !== false" index="/feedback">
          <el-icon><Promotion /></el-icon>
          <template #title>意见反馈</template>
        </el-menu-item>
      </el-sub-menu>

      <!-- 第三组：系统 -->
      <el-sub-menu v-if="showSystemGroup" index="group-system">
        <template #title>
          <el-icon><Setting /></el-icon>
          <span>系统</span>
        </template>

        <el-menu-item v-if="userStore.isDirector" index="/admin/settings">
          <el-icon><Setting /></el-icon>
          <template #title>系统设置</template>
        </el-menu-item>

        <el-menu-item v-if="userStore.isDirector && menus.users" index="/users">
          <el-icon><UserFilled /></el-icon>
          <template #title>用户管理</template>
        </el-menu-item>

        <el-menu-item v-if="menus.prompts" index="/prompts">
          <el-icon><MagicStick /></el-icon>
          <template #title>提示词配置</template>
        </el-menu-item>

        <el-menu-item v-if="userStore.isDirector && menus.aiUsage !== false" index="/admin/ai-usage">
          <el-icon><DataAnalysis /></el-icon>
          <template #title>AI用量统计</template>
        </el-menu-item>
      </el-sub-menu>
    </el-menu>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import LogoMark from '../../components/LogoMark.vue';
import { useUserStore } from '../../stores/user';
import { useConfigStore } from '../../stores/config';
import { notificationApi } from '../../api';

const props = defineProps<{ collapsed?: boolean }>();

const route = useRoute();
const userStore = useUserStore();
const configStore = useConfigStore();

const activeMenu = computed(() => route.path);
const menus = computed(() => configStore.menuVisibility);

// 系统分组：管理员项或提示词配置任一可见时展示（普通成员看不到管理员项）
const showSystemGroup = computed(
  () => userStore.isDirector || menus.value.prompts === true
);

// ==================== 分组手风琴（一次只展开一组，路由切组时自动展开） ====================
const GROUP_WORK = 'group-work';
const GROUP_COLLAB = 'group-collab';
const GROUP_SYSTEM = 'group-system';

/** 当前路由所属分组 */
function groupOf(path: string): string {
  // 团队日志虽然在 /logs 下，但归入「工作」组
  if (path === '/logs/all') return GROUP_WORK;
  if (
    path.startsWith('/dashboard') ||
    path.startsWith('/projects') ||
    path.startsWith('/plans') ||
    path.startsWith('/reports') ||
    path.startsWith('/chat')
  ) {
    return GROUP_WORK;
  }
  if (
    path.startsWith('/logs') ||
    path.startsWith('/todos') ||
    path.startsWith('/inbox') ||
    path.startsWith('/approvals') ||
    path.startsWith('/feedback')
  ) {
    return GROUP_COLLAB;
  }
  if (path.startsWith('/admin') || path.startsWith('/users') || path.startsWith('/prompts')) {
    return GROUP_SYSTEM;
  }
  return GROUP_WORK;
}

const menuRef = ref<any>(null);
const defaultOpeneds = ref<string[]>([groupOf(route.path)]);

/** 展开当前路由所属分组（折叠态由弹出层处理，无需展开） */
function openActiveGroup() {
  if (props.collapsed) return;
  menuRef.value?.open(groupOf(route.path));
}

watch(
  () => route.path,
  () => nextTick(openActiveGroup)
);

// 从折叠恢复时重新展开当前分组
watch(
  () => props.collapsed,
  (collapsed) => {
    if (!collapsed) nextTick(openActiveGroup);
  }
);

// 收件箱未读数（定时轮询刷新徽标）
const unreadCount = ref(0);
let unreadTimer: ReturnType<typeof setInterval> | undefined;

async function refreshUnread() {
  if (!userStore.isLoggedIn) return;
  try {
    const res = await notificationApi.unreadCount();
    unreadCount.value = res.data.count || 0;
  } catch {
    // 忽略轮询失败
  }
}

onMounted(() => {
  // 登录后拉取菜单开关（未加载完成时默认全部可见）
  if (userStore.isLoggedIn && !configStore.loaded) {
    configStore.fetchMenus();
  }
  refreshUnread();
  unreadTimer = setInterval(refreshUnread, 60_000);
  nextTick(openActiveGroup);
});

onUnmounted(() => {
  if (unreadTimer) clearInterval(unreadTimer);
});

// 总监/管理员/项目经理/小组长可查看团队日志
const canViewTeamLogs = computed(() => {
  const role = userStore.user?.role;
  const memberships = userStore.userInfo?.memberships || [];
  const hasManagerOrLeader = memberships.some(
    (m) => m.projectRole === 'manager' || m.projectRole === 'leader'
  );
  return role === 'director' || role === 'admin' || role === 'manager' || role === 'leader' || hasManagerOrLeader;
});
</script>

<style scoped>
.sidebar-content {
  height: 100%;
  display: flex;
  flex-direction: column;
  background: linear-gradient(180deg, #16222f 0%, #1d2939 40%, #1d2939 100%);
}

.logo-area {
  height: 56px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  cursor: pointer;
  border-bottom: 1px solid rgba(255, 255, 255, 0.06);
  flex-shrink: 0;
}

.logo-mark {
  width: 34px;
  height: 34px;
  border-radius: 9px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: linear-gradient(135deg, #409eff 0%, #337ecc 100%);
  box-shadow: 0 2px 8px rgba(64, 158, 255, 0.4);
  flex-shrink: 0;
}

.logo-text {
  color: #fff;
  font-size: 16px;
  font-weight: 600;
  white-space: nowrap;
  letter-spacing: 0.5px;
}

.sidebar-menu {
  border-right: none;
  flex: 1;
  overflow-y: auto;
  padding: 6px 10px;
}

.sidebar-menu:not(.el-menu--collapse) {
  width: 100%;
}

/* 分组标题：作为手风琴的展开/收起入口 */
:deep(.el-sub-menu__title) {
  height: 38px;
  line-height: 38px;
  margin: 6px 0 2px;
  border-radius: 8px;
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.5px;
  color: #7b8794;
  transition: color 0.2s, background 0.2s;
}

:deep(.el-sub-menu__title:hover) {
  background: rgba(255, 255, 255, 0.05) !important;
  color: #cfd8e3;
}

/* 菜单项：圆角、悬浮、选中态 */
:deep(.el-menu-item) {
  position: relative;
  height: 42px;
  line-height: 42px;
  margin: 2px 0;
  border-radius: 8px;
  transition: background 0.2s, color 0.2s;
}

:deep(.el-menu-item:hover) {
  background: rgba(255, 255, 255, 0.07) !important;
  color: #e4e7ed !important;
}

/* 当前项：渐变高亮 + 左侧白色指示条 */
:deep(.el-menu-item.is-active) {
  background: linear-gradient(90deg, rgba(64, 158, 255, 0.95), rgba(64, 158, 255, 0.8)) !important;
  box-shadow: 0 2px 8px rgba(64, 158, 255, 0.35);
  color: #fff !important;
}

:deep(.el-menu-item.is-active::before) {
  content: '';
  position: absolute;
  left: 0;
  top: 50%;
  transform: translateY(-50%);
  width: 3px;
  height: 20px;
  border-radius: 0 3px 3px 0;
  background: #fff;
  box-shadow: 0 0 6px rgba(255, 255, 255, 0.8);
}

:deep(.el-menu-item.is-active .el-icon) {
  color: #fff !important;
}

.menu-title-with-badge {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.menu-badge :deep(.el-badge__content) {
  border: none;
  box-shadow: 0 0 0 2px #1d2939;
}

/* 折叠态：只保留分组图标，悬停由 el-menu 浮层展示名称与二级菜单 */
:deep(.el-menu--collapse .el-sub-menu__title) {
  margin: 4px 0;
  border-radius: 8px;
}

:deep(.el-menu--collapse .el-menu-item) {
  margin: 2px 0;
  border-radius: 8px;
}

:deep(.el-menu--collapse .el-sub-menu.is-active .el-sub-menu__title) {
  background: rgba(64, 158, 255, 0.85) !important;
  color: #fff !important;
}

/* 滚动条 */
.sidebar-menu::-webkit-scrollbar {
  width: 4px;
}
.sidebar-menu::-webkit-scrollbar-thumb {
  background: rgba(255, 255, 255, 0.12);
}
</style>
