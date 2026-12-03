<template>
  <el-dialog
    v-model="visible"
    title="分享计划"
    width="880px"
    class="share-dialog"
    append-to-body
    :close-on-click-modal="false"
  >
    <div class="share-toolbar">
      <div class="share-tip">
        分享链接无需登录即可查看只读计划，可设置访问密码、有效期与展示范围。
      </div>
      <el-button type="primary" size="small" @click="openCreate">
        <el-icon><Plus /></el-icon>新建分享
      </el-button>
    </div>

    <el-alert
      v-if="listError"
      type="error"
      :closable="false"
      show-icon
      class="share-alert"
      :title="listError"
    />

    <div v-loading="loading" class="share-list">
      <el-table v-if="shares.length" :data="shares" size="small" row-key="id">
        <el-table-column label="名称" min-width="130" show-overflow-tooltip>
          <template #default="{ row }">
            <div class="share-name">
              <span>{{ row.name }}</span>
              <el-icon v-if="row.hasPassword" class="lock-icon" title="需要访问密码">
                <Lock />
              </el-icon>
            </div>
          </template>
        </el-table-column>

        <el-table-column label="状态" width="86">
          <template #default="{ row }">
            <el-tag size="small" :type="statusTagType(row.status)" effect="light">
              {{ row.statusText }}
            </el-tag>
          </template>
        </el-table-column>

        <el-table-column label="密码" width="64" align="center">
          <template #default="{ row }">
            <span :class="row.hasPassword ? 'text-regular' : 'text-muted'">
              {{ row.hasPassword ? '有' : '无' }}
            </span>
          </template>
        </el-table-column>

        <el-table-column label="访问次数" width="92" align="center">
          <template #default="{ row }">
            {{ formatViews(row) }}
          </template>
        </el-table-column>

        <el-table-column label="过期时间" width="140">
          <template #default="{ row }">
            <span class="text-regular">{{ formatDateTime(row.expiresAt) }}</span>
          </template>
        </el-table-column>

        <el-table-column label="创建人" width="90" show-overflow-tooltip>
          <template #default="{ row }">
            {{ row.createdBy || '—' }}
          </template>
        </el-table-column>

        <el-table-column label="操作" width="232" align="right">
          <template #default="{ row }">
            <el-button link type="primary" size="small" @click="copyLink(row)">
              复制链接
            </el-button>
            <el-button link type="primary" size="small" @click="openEdit(row)">修改</el-button>
            <el-button
              v-if="row.status === 'valid'"
              link
              type="warning"
              size="small"
              @click="toggleEnabled(row, false)"
            >
              停用
            </el-button>
            <el-button
              v-else-if="row.status === 'disabled'"
              link
              type="success"
              size="small"
              @click="toggleEnabled(row, true)"
            >
              启用
            </el-button>
            <el-button link type="danger" size="small" @click="removeShare(row)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>

      <el-empty
        v-else-if="!loading && !listError"
        description="暂未创建分享链接"
        :image-size="86"
      />
    </div>

    <!-- 新建 / 修改分享 -->
    <el-dialog
      v-model="editorVisible"
      :title="editing ? '修改分享' : '新建分享'"
      width="520px"
      append-to-body
      :close-on-click-modal="false"
      class="share-editor-dialog"
    >
      <el-form label-width="92px" label-position="left" size="small" class="share-form">
        <el-form-item label="分享名称" required>
          <el-input
            v-model="form.name"
            maxlength="100"
            show-word-limit
            placeholder="例如：客户查看链接"
          />
        </el-form-item>

        <el-form-item label="访问密码">
          <div class="password-field">
            <el-input
              v-model="form.password"
              type="password"
              show-password
              clearable
              :disabled="editing !== null && form.clearPassword"
              :placeholder="passwordPlaceholder"
            />
            <el-checkbox
              v-if="editing && editing.hasPassword"
              v-model="form.clearPassword"
              class="clear-password"
            >
              清除现有密码
            </el-checkbox>
          </div>
        </el-form-item>

        <el-form-item label="有效期">
          <div class="expire-field">
            <el-date-picker
              v-model="form.expiresAt"
              type="datetime"
              value-format="YYYY-MM-DD HH:mm:ss"
              placeholder="不填默认 7 天"
              :disabled-date="disabledDate"
              class="expire-picker"
            />
            <div class="field-hint">
              {{ editing ? `当前到期：${formatDateTime(editing.expiresAt)}，留空不修改` : '不填则默认 7 天后过期' }}
            </div>
          </div>
        </el-form-item>

        <el-form-item label="展示范围">
          <el-checkbox-group v-model="scopeKeys" class="scope-group">
            <el-checkbox v-for="option in SCOPE_OPTIONS" :key="option.key" :label="option.key">
              {{ option.label }}
            </el-checkbox>
          </el-checkbox-group>
          <div class="field-hint">
            未勾选的字段不会出现在公开页与公开接口中；任务、日期、进度、里程碑始终展示。
          </div>
        </el-form-item>

        <el-form-item label="访问上限">
          <div class="limit-field">
            <el-switch v-model="form.limitViews" />
            <el-input-number
              v-if="form.limitViews"
              v-model="form.maxViews"
              :min="1"
              :max="1000000"
              size="small"
              controls-position="right"
            />
            <span class="field-hint inline">
              {{ form.limitViews ? '达到上限后链接自动失效' : '不限制访问次数' }}
            </span>
          </div>
        </el-form-item>
      </el-form>

      <template #footer>
        <el-button size="small" :disabled="saving" @click="editorVisible = false">取消</el-button>
        <el-button size="small" type="primary" :loading="saving" @click="submit">
          {{ editing ? '保存修改' : '创建分享' }}
        </el-button>
      </template>
    </el-dialog>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { planShareApi } from '../../api';
import type {
  PlanShareCreateInput,
  PlanShareScope,
  PlanShareSummary,
  PlanShareUpdateInput,
} from '../../types';

interface Props {
  modelValue: boolean;
  projectId: number;
}

const props = defineProps<Props>();

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void;
}>();

const visible = computed({
  get: () => props.modelValue,
  set: (value: boolean) => emit('update:modelValue', value),
});

const DEFAULT_SCOPE: PlanShareScope = {
  showNotes: false,
  showAssignees: true,
  showDeliverables: true,
  showDependencies: true,
};

const SCOPE_OPTIONS: { key: keyof PlanShareScope; label: string }[] = [
  { key: 'showNotes', label: '备注' },
  { key: 'showAssignees', label: '资源分配' },
  { key: 'showDeliverables', label: '交付物' },
  { key: 'showDependencies', label: '任务依赖' },
];

const shares = ref<PlanShareSummary[]>([]);
const loading = ref(false);
const listError = ref('');

const editorVisible = ref(false);
const editing = ref<PlanShareSummary | null>(null);
const saving = ref(false);

const form = reactive({
  name: '',
  password: '',
  clearPassword: false,
  expiresAt: '',
  limitViews: false,
  maxViews: 10,
  scope: { ...DEFAULT_SCOPE },
});

/** 展示范围使用 checkbox-group，绑定为已勾选的 key 列表 */
const scopeKeys = computed<(keyof PlanShareScope)[]>({
  get: () => SCOPE_OPTIONS.filter((option) => form.scope[option.key]).map((option) => option.key),
  set: (keys) => {
    for (const option of SCOPE_OPTIONS) {
      form.scope[option.key] = keys.includes(option.key);
    }
  },
});

const passwordPlaceholder = computed(() => {
  if (!editing.value) return '留空表示无需密码';
  return editing.value.hasPassword ? '留空保持原密码不变' : '留空表示无需密码';
});

watch(
  () => props.modelValue,
  (open) => {
    if (open) {
      editorVisible.value = false;
      loadShares();
    }
  }
);

function statusTagType(status: PlanShareSummary['status']) {
  if (status === 'valid') return 'success';
  if (status === 'expired') return 'warning';
  return 'info';
}

function formatDateTime(value: string | null) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  const pad = (num: number) => String(num).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`;
}

function formatViews(row: PlanShareSummary) {
  if (row.maxViews === null) return String(row.accessCount);
  return `${row.accessCount} / ${row.maxViews}`;
}

function buildLink(token: string) {
  return `${window.location.origin}/share/plan/${token}`;
}

function disabledDate(date: Date) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return date.getTime() < today.getTime();
}

/** 本地时间字符串（YYYY-MM-DD HH:mm:ss）转 ISO，避免时区歧义 */
function toIso(value: string) {
  const date = new Date(value.replace(' ', 'T'));
  return Number.isNaN(date.getTime()) ? value : date.toISOString();
}

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const input = document.createElement('textarea');
    input.value = text;
    input.style.position = 'fixed';
    input.style.opacity = '0';
    document.body.appendChild(input);
    input.select();
    const ok = document.execCommand('copy');
    input.remove();
    return ok;
  }
}

async function loadShares() {
  loading.value = true;
  listError.value = '';
  try {
    const res = await planShareApi.list(props.projectId);
    shares.value = res.data || [];
  } catch (error: any) {
    const message = error?.response?.data?.message || error?.message || '分享列表加载失败';
    listError.value = message;
    shares.value = [];
  } finally {
    loading.value = false;
  }
}

function openCreate() {
  editing.value = null;
  form.name = '';
  form.password = '';
  form.clearPassword = false;
  form.expiresAt = '';
  form.limitViews = false;
  form.maxViews = 10;
  form.scope = { ...DEFAULT_SCOPE };
  editorVisible.value = true;
}

function openEdit(row: PlanShareSummary) {
  editing.value = row;
  form.name = row.name;
  form.password = '';
  form.clearPassword = false;
  form.expiresAt = '';
  form.limitViews = row.maxViews !== null;
  form.maxViews = row.maxViews !== null ? row.maxViews : 10;
  form.scope = { ...DEFAULT_SCOPE, ...row.scope };
  editorVisible.value = true;
}

async function submit() {
  const name = form.name.trim();
  if (!name) {
    ElMessage.warning('请填写分享名称');
    return;
  }
  if (form.limitViews && (!form.maxViews || form.maxViews < 1)) {
    ElMessage.warning('最大访问次数必须为正整数');
    return;
  }

  saving.value = true;
  try {
    if (editing.value) {
      const payload: PlanShareUpdateInput = {
        name,
        scope: { ...form.scope },
        maxViews: form.limitViews ? form.maxViews : null,
      };
      if (form.clearPassword) {
        payload.password = null;
      } else if (form.password) {
        payload.password = form.password;
      }
      if (form.expiresAt) payload.expiresAt = toIso(form.expiresAt);

      await planShareApi.update(props.projectId, editing.value.id, payload);
      ElMessage.success('分享已更新');
    } else {
      const payload: PlanShareCreateInput = {
        name,
        scope: { ...form.scope },
      };
      if (form.password) payload.password = form.password;
      if (form.expiresAt) payload.expiresAt = toIso(form.expiresAt);
      if (form.limitViews) payload.maxViews = form.maxViews;

      const res = await planShareApi.create(props.projectId, payload);
      const token = res.data?.token;
      if (token) {
        const link = buildLink(token);
        const copied = await copyText(link);
        ElMessage.success(copied ? '分享已创建，链接已复制' : '分享已创建，请复制链接');
      } else {
        ElMessage.success('分享已创建');
      }
    }
    editorVisible.value = false;
    await loadShares();
  } catch {
    // 错误提示由全局响应拦截器统一展示
  } finally {
    saving.value = false;
  }
}

async function copyLink(row: PlanShareSummary) {
  const ok = await copyText(buildLink(row.token));
  if (ok) {
    ElMessage.success('链接已复制');
  } else {
    ElMessage.warning('复制失败，请手动复制：' + buildLink(row.token));
  }
}

async function toggleEnabled(row: PlanShareSummary, enabled: boolean) {
  try {
    await planShareApi.update(props.projectId, row.id, { enabled });
    ElMessage.success(enabled ? '已启用' : '已停用');
    await loadShares();
  } catch {
    // 全局拦截器已提示
  }
}

async function removeShare(row: PlanShareSummary) {
  try {
    await ElMessageBox.confirm(
      `确定删除分享「${row.name}」？删除后链接立即失效且不可恢复。`,
      '删除分享',
      {
        type: 'warning',
        confirmButtonText: '删除',
        cancelButtonText: '取消',
      }
    );
  } catch {
    return;
  }
  try {
    await planShareApi.remove(props.projectId, row.id);
    shares.value = shares.value.filter((item) => item.id !== row.id);
    ElMessage.success('分享已删除');
  } catch {
    // 全局拦截器已提示
  }
}
</script>

<style scoped>
.share-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 12px;
}

.share-tip {
  flex: 1 1 380px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--text-secondary);
}

.share-alert {
  margin-bottom: 12px;
}

.share-list {
  min-height: 120px;
}

.share-name {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}

.share-name span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.lock-icon {
  color: var(--warning-color);
  flex: none;
}

.text-regular {
  color: var(--text-regular);
}

.text-muted {
  color: var(--text-placeholder);
}

.password-field,
.expire-field,
.limit-field {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.password-field {
  width: 100%;
}

.password-field .el-input {
  flex: 1 1 220px;
}

.clear-password {
  flex: none;
}

.expire-picker {
  width: 230px;
}

.scope-group {
  display: flex;
  flex-wrap: wrap;
  gap: 2px 10px;
}

.field-hint {
  width: 100%;
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-placeholder);
}

.field-hint.inline {
  width: auto;
}

.share-form :deep(.el-form-item) {
  margin-bottom: 16px;
}

@media (max-width: 768px) {
  .share-toolbar {
    align-items: flex-start;
  }

  .expire-picker {
    width: 100%;
  }
}
</style>
