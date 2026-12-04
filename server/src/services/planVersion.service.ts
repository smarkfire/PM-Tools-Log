/**
 * 项目计划版本服务（阶段 5：版本管理与恢复）
 *
 * 设计要点：
 * - JSONB 全量快照 + 元数据；列表/详情不返回全量 JSON；
 * - 快照保留原任务 ID，恢复时做「旧 ID → 新 ID」映射，不直接复用旧主键；
 * - 保存/恢复均在事务内锁定 project_plans 行，版本号计划内递增；
 * - 恢复采用整体替换：删除当前任务/依赖/资源/交付物/链接与计划级列配置后按快照重建，
 *   恢复前自动保存“恢复前自动快照”，恢复后重算 WBS/depth；
 * - 自动快照写操作后触发，同一计划 30 分钟内最多 1 个；
 * - 保留策略见 PLAN_VERSION_RETENTION：手动版本保留最近 100 个、恢复前自动快照保留最近 20 个、
 *   自动快照最长 180 天、单计划版本总数上限 200 个，保存/恢复后同步清理。
 */
import { PoolClient } from 'pg';
import { queryMany, queryOne, withTransaction } from '../config/db';
import {
  PLAN_SNAPSHOT_SCHEMA_VERSION,
  PlanAggregate,
  PlanAssigneeRow,
  PlanColumnRow,
  PlanDeliverableRow,
  PlanDependencyRow,
  PlanRow,
  PlanSnapshot,
  PlanSnapshotStats,
  PlanSnapshotTask,
  PlanTaskLinkRow,
  PlanTaskRow,
  PlanVersionDetail,
  PlanVersionListResult,
  PlanVersionRow,
  PlanVersionSummary,
  SavePlanVersionInput,
} from '../types';
import { getPlanAggregate } from './plan.service';
import { CriticalPathResult, computeCriticalPath } from './planSchedule.service';

/**
 * 版本保留策略（集中配置，口径见《项目计划管理功能方案》3.13 保留策略）
 * - 手动版本：保留最近 100 个；
 * - 恢复前自动快照：保留最近 20 个（仅恢复流程生成）；
 * - 自动快照：最长保留 180 天，超期清理；
 * - 单计划版本总数上限：200 个，超出时优先清理最旧的自动快照。
 * 最近一个版本永不自动删除。
 */
export const PLAN_VERSION_RETENTION = {
  /** 自动快照最小间隔：同一计划 30 分钟内最多 1 个 */
  autoSnapshotIntervalMs: 30 * 60 * 1000,
  /** 手动版本保留数量 */
  manualKeep: 100,
  /** 恢复前自动快照保留数量 */
  preRestoreAutoKeep: 20,
  /** 自动快照最长保留天数 */
  autoMaxAgeDays: 180,
  /** 单计划版本总数上限 */
  maxVersionsPerPlan: 200,
} as const;

// ==================== 通用工具 ====================

function toDateStr(value: string | Date | null): string | null {
  if (!value) return null;
  if (value instanceof Date) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, '0');
    const d = String(value.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return String(value).slice(0, 10);
}

function toNum(value: number | string | null): number | null {
  return value === null || value === undefined ? null : Number(value);
}

function toIsoString(value: string | Date): string {
  return value instanceof Date ? value.toISOString() : String(value);
}

/** 本地时间格式化为 YYYY-MM-DD HH:mm（用于自动快照名称） */
function formatDateTime(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`;
}

/** 版本行 → 出参摘要 */
function mapVersionSummary(row: PlanVersionRow): PlanVersionSummary {
  return {
    id: row.id,
    versionNo: row.version_no,
    name: row.name,
    description: row.remark,
    taskCount: row.task_count,
    isAuto: row.is_auto,
    createdBy: row.created_by,
    createdByName: row.created_by_name ?? null,
    createdAt: toIsoString(row.created_at),
    restoredFromVersionId: row.restored_from_version_id,
  };
}

/** 锁定计划行（事务内使用，SELECT ... FOR UPDATE） */
async function lockPlan(client: PoolClient, projectId: number): Promise<PlanRow | null> {
  const { rows } = await client.query<PlanRow>(
    'SELECT * FROM project_plans WHERE project_id = $1 FOR UPDATE',
    [projectId]
  );
  return rows[0] || null;
}

/** 计算下一个快照版本号（计划内递增，需在锁定计划行后调用） */
async function nextVersionNo(client: PoolClient, planId: number): Promise<number> {
  const { rows } = await client.query<{ next: number }>(
    'SELECT COALESCE(MAX(version_no), 0) + 1 AS next FROM plan_versions WHERE plan_id = $1',
    [planId]
  );
  return Number(rows[0].next);
}

// ==================== 快照序列化 ====================

/** 读取计划当前状态并生成全量快照 */
export async function buildPlanSnapshot(client: PoolClient, plan: PlanRow): Promise<PlanSnapshot> {
  const taskRes = await client.query<PlanTaskRow>(
    'SELECT * FROM plan_tasks WHERE plan_id = $1 ORDER BY sort_order, id',
    [plan.id]
  );
  const depRes = await client.query<PlanDependencyRow>(
    'SELECT * FROM plan_task_dependencies WHERE plan_id = $1 ORDER BY id',
    [plan.id]
  );
  const assigneeRes = await client.query<PlanAssigneeRow>(
    'SELECT * FROM plan_task_assignees WHERE plan_id = $1 ORDER BY id',
    [plan.id]
  );
  const deliverableRes = await client.query<PlanDeliverableRow>(
    'SELECT * FROM plan_task_deliverables WHERE plan_id = $1 ORDER BY task_id, sort_order, id',
    [plan.id]
  );
  const linkRes = await client.query<PlanTaskLinkRow>(
    'SELECT * FROM plan_task_links WHERE plan_id = $1 ORDER BY task_id, sort_order, id',
    [plan.id]
  );
  // 快照仅保存计划级列配置；用户级覆盖不属于计划内容，恢复时不回滚
  const columnRes = await client.query<PlanColumnRow>(
    'SELECT * FROM plan_columns WHERE plan_id = $1 AND user_id IS NULL ORDER BY sort_order, id',
    [plan.id]
  );

  return {
    schemaVersion: PLAN_SNAPSHOT_SCHEMA_VERSION,
    plan: {
      name: plan.name,
      description: plan.description,
      startDate: toDateStr(plan.start_date),
      endDate: toDateStr(plan.end_date),
      calendar: plan.calendar || {},
      settings: plan.settings || {},
    },
    tasks: taskRes.rows.map((row) => ({
      id: row.id,
      parentId: row.parent_id,
      wbsCode: row.wbs_code,
      depth: row.depth,
      sortOrder: Number(row.sort_order),
      name: row.name,
      taskType: row.task_type,
      startDate: toDateStr(row.start_date),
      endDate: toDateStr(row.end_date),
      durationDays: Number(row.duration_days),
      progress: row.progress,
      priority: row.priority,
      scheduleMode: row.schedule_mode,
      isCollapsed: row.is_collapsed,
      notes: row.notes,
      cellStyles: row.cell_styles || {},
      customFields: row.custom_fields || {},
    })),
    dependencies: depRes.rows.map((row) => ({
      id: row.id,
      predecessorId: row.predecessor_id,
      successorId: row.successor_id,
      depType: row.dep_type,
      lagDays: Number(row.lag_days),
    })),
    assignees: assigneeRes.rows.map((row) => ({
      id: row.id,
      taskId: row.task_id,
      userId: row.user_id,
      allocationPct: Number(row.allocation_pct),
      plannedHours: toNum(row.planned_hours),
      role: row.role,
    })),
    deliverables: deliverableRes.rows.map((row) => ({
      id: row.id,
      taskId: row.task_id,
      name: row.name,
      description: row.description,
      sortOrder: row.sort_order,
    })),
    links: linkRes.rows.map((row) => ({
      id: row.id,
      taskId: row.task_id,
      title: row.title,
      url: row.url,
      linkType: row.link_type,
      sortOrder: row.sort_order,
    })),
    columns: columnRes.rows.map((row) => ({
      columnKey: row.column_key,
      label: row.label,
      visible: row.visible,
      width: row.width,
      sortOrder: row.sort_order,
      isCustom: row.is_custom,
      config: row.config || {},
    })),
  };
}

/** 插入一条版本记录（需在事务内、已锁定计划行后调用） */
async function insertVersion(
  client: PoolClient,
  planId: number,
  userId: number,
  options: {
    name: string;
    remark: string | null;
    snapshot: PlanSnapshot;
    isAuto: boolean;
    restoredFromVersionId?: number | null;
  }
): Promise<PlanVersionRow> {
  const versionNo = await nextVersionNo(client, planId);
  const { rows } = await client.query<PlanVersionRow>(
    `INSERT INTO plan_versions
       (plan_id, version_no, name, remark, snapshot, snapshot_schema_version,
        task_count, is_auto, restored_from_version_id, created_by)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9, $10)
     RETURNING *`,
    [
      planId,
      versionNo,
      options.name,
      options.remark,
      JSON.stringify(options.snapshot),
      PLAN_SNAPSHOT_SCHEMA_VERSION,
      options.snapshot.tasks.length,
      options.isAuto,
      options.restoredFromVersionId ?? null,
      userId,
    ]
  );
  return rows[0];
}

/** 版本清理所需的最小元数据（不加载 snapshot，避免大 JSON 开销） */
interface VersionRetentionMeta {
  id: number;
  version_no: number;
  is_auto: boolean;
  restored_from_version_id: number | null;
  created_at: string | Date;
}

/**
 * 按保留策略清理计划版本（需在事务内、已锁定计划行后调用）。
 *
 * 规则：
 * 1. 恢复前自动快照仅保留最近 preRestoreAutoKeep 个。
 * 2. 自动快照超期：超过 autoMaxAgeDays 的普通自动快照删除；
 *    恢复前自动快照不参与超期清理，避免误删可回退备份。
 * 3. 手动版本仅保留最近 manualKeep 个。
 * 4. 单计划版本总数超过 maxVersionsPerPlan 时，按“最旧普通自动快照 → 最旧手动版本 → 最旧恢复前快照”
 *    的优先级删除，直到满足上限。
 * 5. 最近一个版本（version_no/id 最大）始终保留，任何规则都不会删除它。
 * 6. 被保留下来的恢复前自动快照所指向的版本（restored_from_version_id）一并保护，
 *    避免外键 ON DELETE SET NULL 抹掉“恢复来源”，使快照退化为普通自动快照后被误删。
 */
async function cleanupPlanVersions(client: PoolClient, planId: number): Promise<void> {
  const { rows } = await client.query<VersionRetentionMeta>(
    `SELECT id, version_no, is_auto, restored_from_version_id, created_at
     FROM plan_versions
     WHERE plan_id = $1
     ORDER BY version_no DESC, id DESC`,
    [planId]
  );
  if (rows.length === 0) return;

  const config = PLAN_VERSION_RETENTION;
  const deleted = new Set<number>();
  // rows 已按版本号/ID 倒序，首条即最近版本
  const protectedId = rows[0].id;

  // 普通自动快照（写操作触发）、恢复前自动快照、手动版本
  const autoVersions = rows.filter((row) => row.is_auto && row.restored_from_version_id === null);
  const preRestoreVersions = rows.filter(
    (row) => row.is_auto && row.restored_from_version_id !== null
  );
  const manualVersions = rows.filter((row) => !row.is_auto);

  // 类别内保留最近 N 个（列表均为新→旧）；protectedIds 中的版本不参与删除
  const trimByKeep = (list: VersionRetentionMeta[], keep: number, protectedIds?: Set<number>) => {
    let kept = 0;
    for (const row of list) {
      if (deleted.has(row.id)) continue;
      kept += 1;
      if (row.id === protectedId || protectedIds?.has(row.id)) continue;
      if (kept > keep) deleted.add(row.id);
    }
  };

  // 1. 恢复前自动快照保留最近 N 个
  trimByKeep(preRestoreVersions, config.preRestoreAutoKeep);

  // 保护仍保留的恢复前快照所指向的版本，避免 ON DELETE SET NULL 丢失恢复来源
  const protectedTargets = new Set<number>();
  for (const row of preRestoreVersions) {
    if (deleted.has(row.id)) continue;
    if (row.restored_from_version_id !== null) protectedTargets.add(row.restored_from_version_id);
  }

  // 2. 自动快照超期清理（仅普通自动快照；恢复前快照不参与，避免误删备份）
  const cutoff = Date.now() - config.autoMaxAgeDays * 24 * 60 * 60 * 1000;
  for (const row of autoVersions) {
    if (row.id === protectedId || protectedTargets.has(row.id)) continue;
    const createdAt = new Date(row.created_at).getTime();
    if (Number.isFinite(createdAt) && createdAt < cutoff) deleted.add(row.id);
  }

  // 3. 手动版本保留最近 N 个
  trimByKeep(manualVersions, config.manualKeep, protectedTargets);

  // 4. 单计划总量上限：优先删除最旧的普通自动快照，其次最旧手动版本，最后最旧恢复前快照
  let remaining = rows.filter((row) => !deleted.has(row.id)).length;
  if (remaining > config.maxVersionsPerPlan) {
    const cleanupOrder = [
      ...[...autoVersions].reverse(),
      ...[...manualVersions].reverse(),
      ...[...preRestoreVersions].reverse(),
    ];
    for (const row of cleanupOrder) {
      if (remaining <= config.maxVersionsPerPlan) break;
      if (row.id === protectedId || protectedTargets.has(row.id) || deleted.has(row.id)) continue;
      deleted.add(row.id);
      remaining -= 1;
    }
  }

  if (deleted.size === 0) return;
  const ids = [...deleted];
  const CHUNK = 1000;
  for (let offset = 0; offset < ids.length; offset += CHUNK) {
    await client.query(
      'DELETE FROM plan_versions WHERE plan_id = $1 AND id = ANY($2::int[])',
      [planId, ids.slice(offset, offset + CHUNK)]
    );
  }
}

/** 校验快照结构版本与必备字段，返回错误信息（null 表示兼容） */
function validateSnapshot(snapshot: unknown, schemaVersion: number): string | null {
  if (schemaVersion !== PLAN_SNAPSHOT_SCHEMA_VERSION) {
    return `快照结构版本 ${schemaVersion} 与当前支持的版本 ${PLAN_SNAPSHOT_SCHEMA_VERSION} 不兼容`;
  }
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
    return '快照内容缺失或格式错误';
  }
  const value = snapshot as Record<string, any>;
  if (
    value.schemaVersion !== undefined &&
    value.schemaVersion !== PLAN_SNAPSHOT_SCHEMA_VERSION
  ) {
    return `快照内容版本 ${value.schemaVersion} 与当前支持的版本 ${PLAN_SNAPSHOT_SCHEMA_VERSION} 不兼容`;
  }
  if (!value.plan || typeof value.plan !== 'object' || Array.isArray(value.plan)) {
    return '快照缺少计划主表信息';
  }
  const plan = value.plan as Record<string, any>;
  if (typeof plan.name !== 'string' || !plan.name) {
    return '快照计划主表信息损坏';
  }
  for (const key of ['tasks', 'dependencies', 'assignees', 'deliverables', 'links', 'columns']) {
    if (!Array.isArray(value[key])) return `快照缺少 ${key} 数组`;
  }
  const taskIds = new Set<number>();
  for (const task of value.tasks as unknown[]) {
    if (!task || typeof task !== 'object') return '快照任务数据损坏';
    const t = task as Record<string, any>;
    if (!Number.isInteger(t.id) || typeof t.name !== 'string') return '快照任务数据损坏';
    if (taskIds.has(t.id)) return '快照任务 ID 重复，无法恢复';
    taskIds.add(t.id);
  }
  return null;
}

// ==================== 保存 / 列表 / 详情 / 删除 ====================

export type SavePlanVersionResult =
  | { status: 'ok'; version: PlanVersionSummary }
  | { status: 'conflict'; version: number }
  | { status: 'not_found' };

/** 手动保存当前计划为新版本 */
export async function savePlanVersion(
  projectId: number,
  userId: number,
  input: SavePlanVersionInput
): Promise<SavePlanVersionResult> {
  return withTransaction(async (client) => {
    const locked = await lockPlan(client, projectId);
    if (!locked) return { status: 'not_found' };
    if (locked.version !== input.baseVersion) {
      return { status: 'conflict', version: locked.version };
    }

    const snapshot = await buildPlanSnapshot(client, locked);
    const inserted = await insertVersion(client, locked.id, userId, {
      name: input.name,
      remark: input.description ?? null,
      snapshot,
      isAuto: false,
    });
    const user = await client.query<{ display_name: string }>(
      'SELECT display_name FROM users WHERE id = $1',
      [userId]
    );
    inserted.created_by_name = user.rows[0]?.display_name ?? null;
    await cleanupPlanVersions(client, locked.id);
    return { status: 'ok', version: mapVersionSummary(inserted) };
  });
}

/** 分页列出计划版本（元数据，不含快照 JSON） */
export async function listPlanVersions(
  projectId: number,
  page: number,
  pageSize: number
): Promise<PlanVersionListResult> {
  const safePage = Number.isInteger(page) && page > 0 ? page : 1;
  const safeSize =
    Number.isInteger(pageSize) && pageSize > 0 ? Math.min(pageSize, 100) : 20;

  const plan = await queryOne<{ id: number }>(
    'SELECT id FROM project_plans WHERE project_id = $1',
    [projectId]
  );
  if (!plan) {
    return { items: [], total: 0, page: safePage, pageSize: safeSize };
  }

  const countRow = await queryOne<{ total: string }>(
    'SELECT COUNT(*)::text AS total FROM plan_versions WHERE plan_id = $1',
    [plan.id]
  );
  const total = Number(countRow?.total ?? 0);
  const rows = await queryMany<PlanVersionRow>(
    `SELECT pv.*, u.display_name AS created_by_name
     FROM plan_versions pv
     LEFT JOIN users u ON u.id = pv.created_by
     WHERE pv.plan_id = $1
     ORDER BY pv.version_no DESC
     LIMIT $2 OFFSET $3`,
    [plan.id, safeSize, (safePage - 1) * safeSize]
  );

  return {
    items: rows.map(mapVersionSummary),
    total,
    page: safePage,
    pageSize: safeSize,
  };
}

/** 版本详情：返回摘要 + 快照统计（不返回全量 JSON） */
export async function getPlanVersionDetail(
  projectId: number,
  versionId: number
): Promise<PlanVersionDetail | null> {
  const row = await queryOne<PlanVersionRow>(
    `SELECT pv.*, u.display_name AS created_by_name
     FROM plan_versions pv
     JOIN project_plans pp ON pp.id = pv.plan_id
     LEFT JOIN users u ON u.id = pv.created_by
     WHERE pv.id = $1 AND pp.project_id = $2`,
    [versionId, projectId]
  );
  if (!row) return null;

  const snapshot = row.snapshot || ({} as PlanSnapshot);
  const stats: PlanSnapshotStats = {
    tasks: Array.isArray(snapshot.tasks) ? snapshot.tasks.length : 0,
    dependencies: Array.isArray(snapshot.dependencies) ? snapshot.dependencies.length : 0,
    assignees: Array.isArray(snapshot.assignees) ? snapshot.assignees.length : 0,
    deliverables: Array.isArray(snapshot.deliverables) ? snapshot.deliverables.length : 0,
    links: Array.isArray(snapshot.links) ? snapshot.links.length : 0,
    columns: Array.isArray(snapshot.columns) ? snapshot.columns.length : 0,
    snapshotBytes: Buffer.byteLength(JSON.stringify(snapshot), 'utf8'),
  };

  return {
    summary: mapVersionSummary(row),
    schemaVersion: row.snapshot_schema_version,
    stats,
  };
}

export type DeletePlanVersionResult =
  | { status: 'ok'; deletedId: number }
  | { status: 'not_found' }
  | { status: 'auto_not_allowed'; message: string };

/** 删除手动版本；自动版本由保留策略清理，不允许手动删除 */
export async function deletePlanVersion(
  projectId: number,
  versionId: number
): Promise<DeletePlanVersionResult> {
  return withTransaction(async (client) => {
    const locked = await lockPlan(client, projectId);
    if (!locked) return { status: 'not_found' };

    const { rows } = await client.query<PlanVersionRow>(
      'SELECT * FROM plan_versions WHERE id = $1 AND plan_id = $2',
      [versionId, locked.id]
    );
    const row = rows[0];
    if (!row) return { status: 'not_found' };
    if (row.is_auto) {
      return {
        status: 'auto_not_allowed',
        message: '自动快照由保留策略自动清理，不支持手动删除',
      };
    }

    await client.query('DELETE FROM plan_versions WHERE id = $1', [versionId]);
    return { status: 'ok', deletedId: versionId };
  });
}

// ==================== 自动快照 ====================

export interface AutoSnapshotResult {
  created: boolean;
  reason?: 'no_plan' | 'throttled' | 'error';
  versionId?: number;
  versionNo?: number;
}

/**
 * 写操作成功后按策略生成自动版本。
 * - 同一计划 30 分钟内最多 1 个；
 * - 自动版本保留最近 50 个；
 * - 失败不影响主操作（内部捕获并记录日志）。
 */
export async function maybeCreateAutoSnapshot(
  projectId: number,
  userId: number
): Promise<AutoSnapshotResult> {
  try {
    return await withTransaction(async (client) => {
      const locked = await lockPlan(client, projectId);
      if (!locked) return { created: false, reason: 'no_plan' };

      const last = await client.query<{ created_at: string | Date }>(
        `SELECT created_at FROM plan_versions
         WHERE plan_id = $1 AND is_auto = TRUE
         ORDER BY created_at DESC, id DESC
         LIMIT 1`,
        [locked.id]
      );
      if (last.rows[0]) {
        const elapsed = Date.now() - new Date(last.rows[0].created_at).getTime();
        if (elapsed >= 0 && elapsed < PLAN_VERSION_RETENTION.autoSnapshotIntervalMs) {
          return { created: false, reason: 'throttled' };
        }
      }

      const snapshot = await buildPlanSnapshot(client, locked);
      const inserted = await insertVersion(client, locked.id, userId, {
        name: `自动快照 ${formatDateTime(new Date())}`,
        remark: null,
        snapshot,
        isAuto: true,
      });
      await cleanupPlanVersions(client, locked.id);
      return { created: true, versionId: inserted.id, versionNo: inserted.version_no };
    });
  } catch (err) {
    console.error('[planVersion] 自动快照失败:', (err as Error).message);
    return { created: false, reason: 'error' };
  }
}

// ==================== 恢复 ====================

/** 事务内恢复结果（聚合数据在提交后再查询） */
type RestoreTransactionResult =
  | {
      status: 'ok';
      version: number;
      versionNo: number;
      restoredFromVersionId: number;
      preRestoreVersionId: number;
      preRestoreVersionNo: number;
      taskCount: number;
      criticalPath: CriticalPathResult;
    }
  | { status: 'conflict'; version: number }
  | { status: 'not_found'; message: string }
  | { status: 'incompatible'; message: string };

export type RestorePlanVersionResult =
  | (Extract<RestoreTransactionResult, { status: 'ok' }> & { aggregate: PlanAggregate })
  | Exclude<RestoreTransactionResult, { status: 'ok' }>;

/** 事务内重算并回写 WBS / depth（恢复后调用） */
async function recalcWbsDepth(client: PoolClient, planId: number): Promise<void> {
  const { rows } = await client.query<PlanTaskRow>(
    'SELECT * FROM plan_tasks WHERE plan_id = $1 ORDER BY sort_order, id',
    [planId]
  );
  const ids = new Set(rows.map((row) => row.id));
  const children = new Map<number | null, PlanTaskRow[]>();
  for (const row of rows) {
    const parentId = row.parent_id !== null && ids.has(row.parent_id) ? row.parent_id : null;
    const list = children.get(parentId);
    if (list) list.push(row);
    else children.set(parentId, [row]);
  }
  for (const list of children.values()) {
    list.sort((a, b) => Number(a.sort_order) - Number(b.sort_order) || a.id - b.id);
  }

  const updates: Array<{ id: number; wbsCode: string; depth: number }> = [];
  const walk = (parentId: number | null, prefix: string, depth: number) => {
    const list = children.get(parentId) || [];
    list.forEach((row, index) => {
      const wbsCode = prefix ? `${prefix}.${index + 1}` : `${index + 1}`;
      if (row.wbs_code !== wbsCode || row.depth !== depth) {
        updates.push({ id: row.id, wbsCode, depth });
      }
      walk(row.id, wbsCode, depth + 1);
    });
  };
  walk(null, '', 0);

  if (updates.length > 0) {
    await client.query(
      `UPDATE plan_tasks t
       SET wbs_code = v.wbs_code, depth = v.depth::smallint
       FROM (
         SELECT unnest($1::int[]) AS id,
                unnest($2::varchar[]) AS wbs_code,
                unnest($3::int[]) AS depth
       ) v
       WHERE t.id = v.id`,
      [updates.map((u) => u.id), updates.map((u) => u.wbsCode), updates.map((u) => u.depth)]
    );
  }
}

/**
 * 按快照重建任务，返回旧 ID → 新 ID 映射。
 * - 先一次性分配新主键（nextval），再按父级优先顺序分批插入，避免逐行往返；
 * - 同一批内父子自引用由 PostgreSQL 语句末外键检查兜底；
 * - 环或缺失父级的任务提升为根任务。
 */
async function rebuildTasks(
  client: PoolClient,
  plan: PlanRow,
  userId: number,
  tasks: PlanSnapshotTask[]
): Promise<Map<number, number>> {
  const idMap = new Map<number, number>();
  if (tasks.length === 0) return idMap;

  const oldIds = new Set(tasks.map((task) => task.id));
  const seqRes = await client.query<{ nextval: string }>(
    `SELECT nextval(pg_get_serial_sequence('plan_tasks', 'id')) AS nextval
     FROM generate_series(1, $1)`,
    [tasks.length]
  );
  const newIds = seqRes.rows.map((row) => Number(row.nextval));
  tasks.forEach((task, index) => idMap.set(task.id, newIds[index]));

  // 父级优先排序：父任务先入 visited，保证分批插入时父级已在更早批次
  const ordered: PlanSnapshotTask[] = [];
  const forceRoot = new Set<number>();
  const visited = new Set<number>();
  let pending = [...tasks];
  while (pending.length > 0) {
    const next: PlanSnapshotTask[] = [];
    let progressed = false;
    for (const task of pending) {
      const parentOldId =
        task.parentId !== null && oldIds.has(task.parentId) ? task.parentId : null;
      if (parentOldId === null || visited.has(parentOldId)) {
        ordered.push(task);
        visited.add(task.id);
        progressed = true;
      } else {
        next.push(task);
      }
    }
    if (!progressed) {
      // 快照存在环：剩余任务统一提升为根任务
      for (const task of next) {
        ordered.push(task);
        visited.add(task.id);
        forceRoot.add(task.id);
      }
      break;
    }
    pending = next;
  }

  const CHUNK = 300;
  for (let offset = 0; offset < ordered.length; offset += CHUNK) {
    const chunk = ordered.slice(offset, offset + CHUNK);
    const values: string[] = [];
    const params: unknown[] = [];
    for (const task of chunk) {
      const parentOldId =
        !forceRoot.has(task.id) && task.parentId !== null && oldIds.has(task.parentId)
          ? task.parentId
          : null;
      const parentNewId = parentOldId === null ? null : idMap.get(parentOldId) ?? null;
      const base = params.length;
      values.push(
        `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, ` +
          `$${base + 7}, $${base + 8}, $${base + 9}::date, $${base + 10}::date, $${base + 11}, ` +
          `$${base + 12}, $${base + 13}, $${base + 14}, $${base + 15}, $${base + 16}, ` +
          `$${base + 17}::jsonb, $${base + 18}::jsonb, $${base + 19})`
      );
      params.push(
        idMap.get(task.id),
        plan.id,
        plan.project_id,
        parentNewId,
        task.depth ?? 0,
        task.sortOrder,
        task.name,
        task.taskType,
        task.startDate,
        task.endDate,
        task.durationDays,
        task.progress,
        task.priority,
        task.scheduleMode,
        task.isCollapsed,
        task.notes,
        JSON.stringify(task.cellStyles ?? {}),
        JSON.stringify(task.customFields ?? {}),
        userId
      );
    }
    await client.query(
      `INSERT INTO plan_tasks
         (id, plan_id, project_id, parent_id, depth, sort_order, name, task_type,
          start_date, end_date, duration_days, progress, priority, schedule_mode,
          is_collapsed, notes, cell_styles, custom_fields, created_by)
       VALUES ${values.join(', ')}`,
      params
    );
  }

  return idMap;
}

/**
 * 恢复到指定版本。
 * - 校验版本归属与快照兼容性；
 * - 恢复前自动保存“恢复前自动快照”；
 * - 事务内整体替换任务/依赖/资源/交付物/链接/计划级列配置，并恢复计划字段；
 * - 重算 WBS/depth，计划并发锁版本 +1。
 */
export async function restorePlanVersion(
  projectId: number,
  userId: number,
  versionId: number,
  baseVersion: number
): Promise<RestorePlanVersionResult> {
  const result = await withTransaction<RestoreTransactionResult>(async (client) => {
    const locked = await lockPlan(client, projectId);
    if (!locked) return { status: 'not_found', message: '项目不存在' };
    if (locked.version !== baseVersion) {
      return { status: 'conflict', version: locked.version };
    }

    const versionRes = await client.query<PlanVersionRow>(
      'SELECT * FROM plan_versions WHERE id = $1 AND plan_id = $2',
      [versionId, locked.id]
    );
    const versionRow = versionRes.rows[0];
    if (!versionRow) {
      return { status: 'not_found', message: '版本不存在或不属于当前计划' };
    }

    const compatibilityError = validateSnapshot(
      versionRow.snapshot,
      versionRow.snapshot_schema_version
    );
    if (compatibilityError) {
      return { status: 'incompatible', message: compatibilityError };
    }
    const snapshot = versionRow.snapshot;

    // 1. 恢复前自动快照（记录 restored_from_version_id，便于追溯与回退）
    const preSnapshot = await buildPlanSnapshot(client, locked);
    const preRestore = await insertVersion(client, locked.id, userId, {
      name: `恢复前自动快照 ${formatDateTime(new Date())}`,
      remark: `恢复到版本 v${versionRow.version_no} 前的自动备份`,
      snapshot: preSnapshot,
      isAuto: true,
      restoredFromVersionId: versionId,
    });

    // 2. 清空当前计划内容（依赖/资源/交付物/链接随任务级联，显式删除更直观）
    await client.query('DELETE FROM plan_task_dependencies WHERE plan_id = $1', [locked.id]);
    await client.query('DELETE FROM plan_task_assignees WHERE plan_id = $1', [locked.id]);
    await client.query('DELETE FROM plan_task_deliverables WHERE plan_id = $1', [locked.id]);
    await client.query('DELETE FROM plan_task_links WHERE plan_id = $1', [locked.id]);
    await client.query('DELETE FROM plan_tasks WHERE plan_id = $1', [locked.id]);
    await client.query('DELETE FROM plan_columns WHERE plan_id = $1 AND user_id IS NULL', [
      locked.id,
    ]);

    // 3. 重建任务（旧 ID → 新 ID 映射）
    const idMap = await rebuildTasks(client, locked, userId, snapshot.tasks);

    // 4. 重建依赖（两端映射成功才插入；分批多行 INSERT）
    {
      const rows = snapshot.dependencies
        .map((dep) => ({
          predecessorId: idMap.get(dep.predecessorId),
          successorId: idMap.get(dep.successorId),
          dep,
        }))
        .filter(
          (item) =>
            item.predecessorId && item.successorId && item.predecessorId !== item.successorId
        );
      for (let offset = 0; offset < rows.length; offset += 1000) {
        const chunk = rows.slice(offset, offset + 1000);
        const values: string[] = [];
        const params: unknown[] = [];
        for (const item of chunk) {
          const base = params.length;
          values.push(
            `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}::numeric)`
          );
          params.push(
            locked.id,
            item.predecessorId,
            item.successorId,
            item.dep.depType,
            item.dep.lagDays
          );
        }
        if (values.length > 0) {
          await client.query(
            `INSERT INTO plan_task_dependencies
               (plan_id, predecessor_id, successor_id, dep_type, lag_days)
             VALUES ${values.join(', ')}`,
            params
          );
        }
      }
    }

    // 5. 重建资源分配（过滤已不存在的用户，避免外键失败；分批多行 INSERT）
    const assigneeUserIds = [...new Set(snapshot.assignees.map((item) => item.userId))];
    let existingUserIds = new Set<number>();
    if (assigneeUserIds.length > 0) {
      const userRes = await client.query<{ id: number }>(
        'SELECT id FROM users WHERE id = ANY($1::int[])',
        [assigneeUserIds]
      );
      existingUserIds = new Set(userRes.rows.map((row) => row.id));
    }
    {
      const rows = snapshot.assignees
        .map((assignee) => ({ ...assignee, mappedTaskId: idMap.get(assignee.taskId) }))
        .filter(
          (item) =>
            item.mappedTaskId !== undefined && existingUserIds.has(item.userId)
        );
      for (let offset = 0; offset < rows.length; offset += 1000) {
        const chunk = rows.slice(offset, offset + 1000);
        const values: string[] = [];
        const params: unknown[] = [];
        for (const item of chunk) {
          const base = params.length;
          values.push(
            `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}::numeric, ` +
              `$${base + 5}::numeric, $${base + 6})`
          );
          params.push(
            locked.id,
            item.mappedTaskId,
            item.userId,
            item.allocationPct,
            item.plannedHours,
            item.role
          );
        }
        if (values.length > 0) {
          await client.query(
            `INSERT INTO plan_task_assignees
               (plan_id, task_id, user_id, allocation_pct, planned_hours, role)
             VALUES ${values.join(', ')}`,
            params
          );
        }
      }
    }

    // 6. 重建交付物（分批多行 INSERT）
    {
      const rows = snapshot.deliverables
        .map((deliverable) => ({ ...deliverable, mappedTaskId: idMap.get(deliverable.taskId) }))
        .filter((item) => item.mappedTaskId !== undefined);
      for (let offset = 0; offset < rows.length; offset += 1000) {
        const chunk = rows.slice(offset, offset + 1000);
        const values: string[] = [];
        const params: unknown[] = [];
        for (const item of chunk) {
          const base = params.length;
          values.push(
            `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5})`
          );
          params.push(
            locked.id,
            item.mappedTaskId,
            item.name,
            item.description,
            item.sortOrder
          );
        }
        if (values.length > 0) {
          await client.query(
            `INSERT INTO plan_task_deliverables (plan_id, task_id, name, description, sort_order)
             VALUES ${values.join(', ')}`,
            params
          );
        }
      }
    }

    // 7. 重建任务链接（分批多行 INSERT）
    {
      const rows = snapshot.links
        .map((link) => ({ ...link, mappedTaskId: idMap.get(link.taskId) }))
        .filter((item) => item.mappedTaskId !== undefined);
      for (let offset = 0; offset < rows.length; offset += 1000) {
        const chunk = rows.slice(offset, offset + 1000);
        const values: string[] = [];
        const params: unknown[] = [];
        for (const item of chunk) {
          const base = params.length;
          values.push(
            `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6})`
          );
          params.push(
            locked.id,
            item.mappedTaskId,
            item.title,
            item.url,
            item.linkType,
            item.sortOrder
          );
        }
        if (values.length > 0) {
          await client.query(
            `INSERT INTO plan_task_links (plan_id, task_id, title, url, link_type, sort_order)
             VALUES ${values.join(', ')}`,
            params
          );
        }
      }
    }

    // 8. 恢复计划字段与计划级列配置
    const planSnapshot = snapshot.plan;
    const updatedRes = await client.query<{ version: number }>(
      `UPDATE project_plans SET
         name = $1,
         description = $2,
         start_date = $3::date,
         end_date = $4::date,
         calendar = $5::jsonb,
         settings = $6::jsonb,
         version = version + 1,
         updated_at = NOW()
       WHERE id = $7
       RETURNING version`,
      [
        planSnapshot.name,
        planSnapshot.description ?? null,
        planSnapshot.startDate,
        planSnapshot.endDate,
        JSON.stringify(planSnapshot.calendar ?? {}),
        JSON.stringify(planSnapshot.settings ?? {}),
        locked.id,
      ]
    );
    const newVersion = updatedRes.rows[0].version;

    for (const column of snapshot.columns) {
      await client.query(
        `INSERT INTO plan_columns
           (plan_id, user_id, column_key, label, visible, width, sort_order, is_custom, config)
         VALUES ($1, NULL, $2, $3, $4, $5, $6, $7, $8::jsonb)`,
        [
          locked.id,
          column.columnKey,
          column.label,
          column.visible,
          column.width,
          column.sortOrder,
          column.isCustom,
          JSON.stringify(column.config ?? {}),
        ]
      );
    }

    // 9. 重算 WBS/depth，并基于恢复后的数据重算关键路径
    await recalcWbsDepth(client, locked.id);
    const restoredTaskRes = await client.query<PlanTaskRow>(
      'SELECT * FROM plan_tasks WHERE plan_id = $1 ORDER BY sort_order, id',
      [locked.id]
    );
    const restoredDepRes = await client.query<PlanDependencyRow>(
      'SELECT * FROM plan_task_dependencies WHERE plan_id = $1 ORDER BY id',
      [locked.id]
    );
    const criticalPath = computeCriticalPath(
      restoredTaskRes.rows,
      restoredDepRes.rows,
      planSnapshot.calendar ?? {}
    );

    await cleanupPlanVersions(client, locked.id);

    return {
      status: 'ok',
      version: newVersion,
      versionNo: versionRow.version_no,
      restoredFromVersionId: versionId,
      preRestoreVersionId: preRestore.id,
      preRestoreVersionNo: preRestore.version_no,
      taskCount: snapshot.tasks.length,
      criticalPath,
    };
  });

  if (result.status !== 'ok') return result;

  // 事务提交后返回恢复后的完整聚合数据
  const aggregate = await getPlanAggregate(projectId, userId);
  if (!aggregate) return { status: 'not_found', message: '项目不存在' };
  return { ...result, aggregate };
}
