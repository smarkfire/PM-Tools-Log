/**
 * 项目计划服务（只读聚合）
 *
 * 约定：
 * - 一个项目对应一个计划（project_plans.project_id 唯一）；
 * - 首次访问时按需创建空计划（名称默认「<项目名>计划」、起止默认取项目起止），
 *   依靠唯一约束 + ON CONFLICT DO NOTHING 保证并发创建幂等；
 * - WBS 编号按 parent_id + sort_order 递归推导，读取时计算，不依赖缓存列；
 * - 聚合查询一次性批量取回各表数据，避免 N+1。
 */
import { PoolClient } from 'pg';
import { queryMany, queryOne, withTransaction } from '../config/db';
import {
  CreatePlanAssigneeInput,
  CreatePlanDeliverableInput,
  CreatePlanDependencyInput,
  CreatePlanTaskInput,
  CreatePlanTaskLinkInput,
  MovePlanTaskInput,
  PlanAggregate,
  PlanAssigneeRow,
  PlanAssigneeView,
  PlanColumnInput,
  PlanColumnRow,
  PlanColumnView,
  PlanDeliverableRow,
  PlanDeliverableView,
  PlanDependencyRow,
  PlanDependencyView,
  PlanMemberView,
  PlanRow,
  PlanTaskLinkRow,
  PlanTaskLinkView,
  PlanTaskRow,
  PlanTaskView,
  PlanView,
  ProjectRole,
  SavePlanColumnsInput,
  UpdatePlanAssigneeInput,
  UpdatePlanDeliverableInput,
  UpdatePlanDependencyInput,
  UpdatePlanInput,
  UpdatePlanTaskInput,
  UpdatePlanTaskLinkInput,
} from '../types';
import {
  CriticalPathResult,
  PlanScheduleWarning,
  computeCriticalPath,
  countWorkdays,
  endDateFromStart,
  normalizeCalendar,
  schedulePlan,
  startDateFromEnd,
} from './planSchedule.service';

/** DATE 值转 YYYY-MM-DD（pg 默认把 DATE 解析为本地时区的 Date，不能用 toISOString 截断） */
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

function mapPlan(row: PlanRow): PlanView {
  return {
    id: row.id,
    projectId: row.project_id,
    name: row.name,
    description: row.description,
    startDate: toDateStr(row.start_date),
    endDate: toDateStr(row.end_date),
    calendar: row.calendar || {},
    settings: row.settings || {},
    version: row.version,
  };
}

/** 获取项目计划；不存在则创建空计划（幂等），项目不存在返回 null */
export async function getOrCreatePlan(projectId: number, userId: number): Promise<PlanRow | null> {
  const existing = await queryOne<PlanRow>('SELECT * FROM project_plans WHERE project_id = $1', [
    projectId,
  ]);
  if (existing) return existing;

  const created = await queryOne<PlanRow>(
    `INSERT INTO project_plans (project_id, name, start_date, end_date, created_by)
     SELECT p.id, p.name || '计划', p.start_date, p.end_date, $2
     FROM projects p
     WHERE p.id = $1
     ON CONFLICT (project_id) DO NOTHING
     RETURNING *`,
    [projectId, userId]
  );
  if (created) return created;

  // 并发创建：另一请求已插入，回查一次
  return queryOne<PlanRow>('SELECT * FROM project_plans WHERE project_id = $1', [projectId]);
}

/** 依赖/交付物/链接按任务分组 */
function groupByTask<T extends { task_id: number }>(rows: T[]): Map<number, T[]> {
  const map = new Map<number, T[]>();
  for (const row of rows) {
    const list = map.get(row.task_id);
    if (list) list.push(row);
    else map.set(row.task_id, [row]);
  }
  return map;
}

function mapAssignee(row: PlanAssigneeRow): PlanAssigneeView {
  return {
    id: row.id,
    userId: row.user_id,
    username: row.username || '',
    displayName: row.display_name || '',
    allocationPct: Number(row.allocation_pct),
    plannedHours: toNum(row.planned_hours),
    role: row.role,
  };
}

function mapDeliverable(row: PlanDeliverableRow): PlanDeliverableView {
  return { id: row.id, name: row.name, description: row.description, sortOrder: row.sort_order };
}

function mapLink(row: PlanTaskLinkRow): PlanTaskLinkView {
  return {
    id: row.id,
    title: row.title,
    url: row.url,
    linkType: row.link_type,
    sortOrder: row.sort_order,
  };
}

function mapTaskView(
  row: PlanTaskRow,
  wbsCode: string,
  depth: number,
  assignees: Map<number, PlanAssigneeRow[]>,
  deliverables: Map<number, PlanDeliverableRow[]>,
  links: Map<number, PlanTaskLinkRow[]>
): PlanTaskView {
  return {
    id: row.id,
    parentId: row.parent_id,
    wbsCode,
    depth,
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
    assignees: (assignees.get(row.id) || []).map(mapAssignee),
    deliverables: (deliverables.get(row.id) || []).map(mapDeliverable),
    links: (links.get(row.id) || []).map(mapLink),
  };
}

/**
 * 构建任务树（扁平先序列表）：按 parent_id 分组、sort_order 排序，递归生成 WBS 与深度。
 * 已导出的纯函数，便于单测与复用。
 */
export function buildTaskTree(
  rows: PlanTaskRow[],
  assigneeRows: PlanAssigneeRow[],
  deliverableRows: PlanDeliverableRow[],
  linkRows: PlanTaskLinkRow[]
): PlanTaskView[] {
  const assignees = groupByTask(assigneeRows);
  const deliverables = groupByTask(deliverableRows);
  const links = groupByTask(linkRows);
  const ids = new Set(rows.map((r) => r.id));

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

  const result: PlanTaskView[] = [];
  const walk = (parentId: number | null, prefix: string, depth: number) => {
    const list = children.get(parentId) || [];
    list.forEach((row, index) => {
      const wbsCode = prefix ? `${prefix}.${index + 1}` : `${index + 1}`;
      result.push(mapTaskView(row, wbsCode, depth, assignees, deliverables, links));
      walk(row.id, wbsCode, depth + 1);
    });
  };
  walk(null, '', 0);
  return result;
}

function mapColumn(row: PlanColumnRow): PlanColumnView {
  return {
    columnKey: row.column_key,
    label: row.label,
    visible: row.visible,
    width: row.width,
    sortOrder: row.sort_order,
    isCustom: row.is_custom,
    config: row.config || {},
  };
}

/** 计划级默认列 + 当前用户覆盖列（同 columnKey 以用户为准），按 sortOrder 排序 */
function mergeColumns(rows: PlanColumnRow[]): PlanColumnView[] {
  const merged = new Map<string, PlanColumnView>();
  for (const row of rows) {
    if (row.user_id === null) merged.set(row.column_key, mapColumn(row));
  }
  for (const row of rows) {
    if (row.user_id !== null) merged.set(row.column_key, mapColumn(row));
  }
  return [...merged.values()].sort((a, b) => a.sortOrder - b.sortOrder);
}

/** 由已查出的原始行组装聚合出参（纯函数，便于验证结构） */
export function buildPlanAggregate(
  plan: PlanRow,
  taskRows: PlanTaskRow[],
  dependencyRows: PlanDependencyRow[],
  assigneeRows: PlanAssigneeRow[],
  deliverableRows: PlanDeliverableRow[],
  linkRows: PlanTaskLinkRow[],
  columnRows: PlanColumnRow[],
  memberRows: PlanMemberRow[],
  groupRows: PlanMemberGroupRow[]
): PlanAggregate {
  const groupsByUser = new Map<number, PlanMemberGroupRow[]>();
  for (const g of groupRows) {
    const list = groupsByUser.get(g.user_id);
    if (list) list.push(g);
    else groupsByUser.set(g.user_id, [g]);
  }

  const members: PlanMemberView[] = memberRows.map((m) => {
    const groups = groupsByUser.get(m.user_id) || [];
    const groupIds = groups.map((g) => g.group_id);
    const groupNames = groups.map((g) => g.name);
    // 兼容未写入多组关系表的旧数据：回退到主组
    if (groupIds.length === 0 && m.primary_group_id !== null) {
      groupIds.push(m.primary_group_id);
      if (m.primary_group_name) groupNames.push(m.primary_group_name);
    }
    return {
      userId: m.user_id,
      username: m.username,
      displayName: m.display_name,
      projectRole: m.project_role,
      groupIds,
      groupNames,
    };
  });

  const dependencies: PlanDependencyView[] = dependencyRows.map((d) => ({
    id: d.id,
    predecessorId: d.predecessor_id,
    successorId: d.successor_id,
    depType: d.dep_type,
    lagDays: Number(d.lag_days),
  }));

  return {
    plan: mapPlan(plan),
    tasks: buildTaskTree(taskRows, assigneeRows, deliverableRows, linkRows),
    dependencies,
    columns: mergeColumns(columnRows),
    members,
  };
}

/** 项目成员查询行 */
export interface PlanMemberRow {
  user_id: number;
  username: string;
  display_name: string;
  project_role: ProjectRole;
  primary_group_id: number | null;
  primary_group_name: string | null;
}

export interface PlanMemberGroupRow {
  user_id: number;
  group_id: number;
  name: string;
}

/** 获取计划聚合数据；项目不存在返回 null（权限由控制器先行校验） */
export async function getPlanAggregate(
  projectId: number,
  userId: number
): Promise<PlanAggregate | null> {
  const plan = await getOrCreatePlan(projectId, userId);
  if (!plan) return null;

  const [taskRows, dependencyRows, assigneeRows, deliverableRows, linkRows, columnRows, memberRows, groupRows] =
    await Promise.all([
      queryMany<PlanTaskRow>('SELECT * FROM plan_tasks WHERE plan_id = $1', [plan.id]),
      queryMany<PlanDependencyRow>('SELECT * FROM plan_task_dependencies WHERE plan_id = $1 ORDER BY id', [
        plan.id,
      ]),
      queryMany<PlanAssigneeRow>(
        `SELECT pa.*, u.username, u.display_name
         FROM plan_task_assignees pa
         JOIN users u ON u.id = pa.user_id
         WHERE pa.plan_id = $1
         ORDER BY pa.id`,
        [plan.id]
      ),
      queryMany<PlanDeliverableRow>(
        'SELECT * FROM plan_task_deliverables WHERE plan_id = $1 ORDER BY task_id, sort_order, id',
        [plan.id]
      ),
      queryMany<PlanTaskLinkRow>(
        'SELECT * FROM plan_task_links WHERE plan_id = $1 ORDER BY task_id, sort_order, id',
        [plan.id]
      ),
      queryMany<PlanColumnRow>(
        `SELECT * FROM plan_columns
         WHERE plan_id = $1 AND (user_id IS NULL OR user_id = $2)
         ORDER BY sort_order, id`,
        [plan.id, userId]
      ),
      queryMany<PlanMemberRow>(
        `SELECT pm.user_id, u.username, u.display_name, pm.project_role,
                pm.group_id AS primary_group_id, g.name AS primary_group_name
         FROM project_members pm
         JOIN users u ON u.id = pm.user_id
         LEFT JOIN project_groups g ON g.id = pm.group_id
         WHERE pm.project_id = $1
         ORDER BY u.display_name`,
        [projectId]
      ),
      queryMany<PlanMemberGroupRow>(
        `SELECT pgm.user_id, pg.id AS group_id, pg.name
         FROM project_group_members pgm
         JOIN project_groups pg ON pg.id = pgm.group_id
         WHERE pgm.project_id = $1
         ORDER BY pg.name`,
        [projectId]
      ),
    ]);

  return buildPlanAggregate(
    plan,
    taskRows,
    dependencyRows,
    assigneeRows,
    deliverableRows,
    linkRows,
    columnRows,
    memberRows,
    groupRows
  );
}

/** 仅获取任务树（扁平先序，含 WBS）；项目不存在返回 null */
export async function getPlanTasks(
  projectId: number,
  userId: number
): Promise<PlanTaskView[] | null> {
  const aggregate = await getPlanAggregate(projectId, userId);
  if (!aggregate) return null;
  return aggregate.tasks;
}

export type UpdatePlanResult =
  | {
      status: 'ok';
      plan: PlanView;
      /** 是否因日历变化触发了全量重排 */
      rescheduled: boolean;
      affectedTasks?: PlanTaskView[];
      warnings?: PlanScheduleWarning[];
      projectStartDate?: string | null;
      projectEndDate?: string | null;
    }
  | { status: 'conflict'; version: number }
  | { status: 'not_found' };

/**
 * 更新计划名称、起止时间、工作日历与设置
 * - baseVersion 乐观锁（事务内锁定计划行）；
 * - calendar/settings 按字段合并，未传字段保持原值；
 * - 日历发生变化时在同一事务内执行一次全量重排，保证节假日修改后日期立即一致。
 */
export async function updatePlan(
  projectId: number,
  userId: number,
  input: UpdatePlanInput
): Promise<UpdatePlanResult> {
  const current = await getOrCreatePlan(projectId, userId);
  if (!current) return { status: 'not_found' };

  return withTransaction(async (client) => {
    const locked = await lockPlan(client, projectId);
    if (!locked) return { status: 'not_found' };
    if (locked.version !== input.baseVersion) {
      return { status: 'conflict', version: locked.version };
    }

    // 日历按字段合并后归一化，避免局部更新丢掉 workdays/holidays
    const calendar = input.calendar
      ? normalizeCalendar({ ...(locked.calendar || {}), ...input.calendar })
      : null;

    // 设置按字段合并：仅覆盖传入的 gantt 字段，其余设置保持原值
    const settings = input.settings?.gantt
      ? {
          ...(locked.settings || {}),
          gantt: { ...((locked.settings || {}).gantt || {}), ...input.settings.gantt },
        }
      : null;

    const updatedRes = await client.query<PlanRow>(
      `UPDATE project_plans SET
         name = COALESCE($1::varchar, name),
         start_date = COALESCE($2::date, start_date),
         end_date = COALESCE($3::date, end_date),
         calendar = COALESCE($4::jsonb, calendar),
         settings = COALESCE($5::jsonb, settings),
         version = version + 1,
         updated_at = NOW()
       WHERE id = $6
       RETURNING *`,
      [
        input.name ?? null,
        input.startDate ?? null,
        input.endDate ?? null,
        calendar ? JSON.stringify(calendar) : null,
        settings ? JSON.stringify(settings) : null,
        locked.id,
      ]
    );
    const updated = updatedRes.rows[0];
    if (!updated) return { status: 'conflict', version: locked.version };

    const calendarChanged =
      calendar !== null &&
      JSON.stringify(normalizeCalendar(locked.calendar || {})) !== JSON.stringify(calendar);

    if (calendarChanged) {
      const dependencies = await loadDependencyRows(client, locked.id);
      const scheduled = await reschedulePlan(client, locked.id, calendar!, dependencies);
      return {
        status: 'ok',
        plan: mapPlan(updated),
        rescheduled: true,
        affectedTasks: scheduled.affectedTasks,
        warnings: scheduled.warnings,
        projectStartDate: scheduled.projectStartDate,
        projectEndDate: scheduled.projectEndDate,
      };
    }

    return { status: 'ok', plan: mapPlan(updated), rescheduled: false };
  });
}

// ==================== 阶段 2：任务编辑 / 层级调整 / 列配置 ====================

/** 同级排序步长（NUMERIC(20,6) 分数排序） */
const SORT_STEP = 1000;
/** 相邻排序值最小间隔；小于该值时对该同级整体重排 */
const SORT_MIN_GAP = 0.001;

/** 任务写操作结果 */
export type PlanTaskMutationResult =
  | {
      status: 'ok';
      version: number;
      task: PlanTaskView | null;
      affectedTasks: PlanTaskView[];
      deletedTaskIds?: number[];
      /** 日期/工期变更后的排期告警（手动任务依赖冲突等） */
      warnings?: PlanScheduleWarning[];
      /** 排期后计划的起止日期（仅日期/工期相关变更返回） */
      projectStartDate?: string | null;
      projectEndDate?: string | null;
    }
  | { status: 'conflict'; version: number }
  | { status: 'not_found'; message: string }
  | { status: 'invalid'; message: string };

/** 列配置写操作结果 */
export type PlanColumnResult =
  | { status: 'ok'; version: number; columns: PlanColumnView[] }
  | { status: 'conflict'; version: number }
  | { status: 'not_found' };

interface TaskStructureSnapshot {
  parentId: number | null;
  sortOrder: number;
  wbsCode: string | null;
  depth: number;
}

/** 锁定计划行（事务内使用，SELECT ... FOR UPDATE） */
async function lockPlan(client: PoolClient, projectId: number): Promise<PlanRow | null> {
  const { rows } = await client.query<PlanRow>(
    'SELECT * FROM project_plans WHERE project_id = $1 FOR UPDATE',
    [projectId]
  );
  return rows[0] || null;
}

/** 计划版本 +1（返回新版本号） */
async function bumpPlanVersion(client: PoolClient, planId: number): Promise<number> {
  const { rows } = await client.query<{ version: number }>(
    'UPDATE project_plans SET version = version + 1, updated_at = NOW() WHERE id = $1 RETURNING version',
    [planId]
  );
  return rows[0].version;
}

/** 查询计划全部任务（按同级排序） */
async function loadTaskRows(client: PoolClient, planId: number): Promise<PlanTaskRow[]> {
  const { rows } = await client.query<PlanTaskRow>(
    'SELECT * FROM plan_tasks WHERE plan_id = $1 ORDER BY sort_order, id',
    [planId]
  );
  return rows;
}

function sortSiblings(rows: PlanTaskRow[]): PlanTaskRow[] {
  return [...rows].sort((a, b) => Number(a.sort_order) - Number(b.sort_order) || a.id - b.id);
}

/** 记录任务结构快照，用于计算受影响任务 */
function snapshotTaskStructure(rows: PlanTaskRow[]): Map<number, TaskStructureSnapshot> {
  const map = new Map<number, TaskStructureSnapshot>();
  for (const row of rows) {
    map.set(row.id, {
      parentId: row.parent_id,
      sortOrder: Number(row.sort_order),
      wbsCode: row.wbs_code,
      depth: row.depth,
    });
  }
  return map;
}

/** 按 parent_id + sort_order 计算 WBS 与深度 */
function computeWbsMap(rows: PlanTaskRow[]): Map<number, { wbsCode: string; depth: number }> {
  const ids = new Set(rows.map((r) => r.id));
  const children = new Map<number | null, PlanTaskRow[]>();
  for (const row of rows) {
    const parentId = row.parent_id !== null && ids.has(row.parent_id) ? row.parent_id : null;
    const list = children.get(parentId);
    if (list) list.push(row);
    else children.set(parentId, [row]);
  }
  for (const list of children.values()) list.sort((a, b) => Number(a.sort_order) - Number(b.sort_order) || a.id - b.id);

  const result = new Map<number, { wbsCode: string; depth: number }>();
  const walk = (parentId: number | null, prefix: string, depth: number) => {
    const list = children.get(parentId) || [];
    list.forEach((row, index) => {
      const wbsCode = prefix ? `${prefix}.${index + 1}` : `${index + 1}`;
      result.set(row.id, { wbsCode, depth });
      walk(row.id, wbsCode, depth + 1);
    });
  };
  walk(null, '', 0);
  return result;
}

/**
 * 事务内重算并回写 WBS / 深度缓存，返回重算后的任务行与 WBS 映射
 * （行对象上的 wbs_code/depth 同步更新，便于后续计算受影响任务）
 */
export async function recalcAndPersistTree(
  client: PoolClient,
  planId: number
): Promise<{ rows: PlanTaskRow[]; wbs: Map<number, { wbsCode: string; depth: number }> }> {
  const rows = await loadTaskRows(client, planId);
  const wbs = computeWbsMap(rows);
  // 批量回写变更行（5000 任务仅 1 次 UPDATE，避免逐行往返）
  const ids: number[] = [];
  const codes: string[] = [];
  const depths: number[] = [];
  for (const row of rows) {
    const target = wbs.get(row.id);
    if (!target) continue;
    if (row.wbs_code !== target.wbsCode || row.depth !== target.depth) {
      row.wbs_code = target.wbsCode;
      row.depth = target.depth;
      ids.push(row.id);
      codes.push(target.wbsCode);
      depths.push(target.depth);
    }
  }
  if (ids.length > 0) {
    await client.query(
      `UPDATE plan_tasks t
       SET wbs_code = v.wbs_code, depth = v.depth::smallint
       FROM (
         SELECT unnest($1::int[]) AS id,
                unnest($2::varchar[]) AS wbs_code,
                unnest($3::int[]) AS depth
       ) v
       WHERE t.id = v.id`,
      [ids, codes, depths]
    );
  }
  return { rows, wbs };
}

/** 构建任务出参（可只返回指定 ID 集合；WBS 由内存树计算） */
async function loadTaskViews(
  client: PoolClient,
  planId: number,
  rows: PlanTaskRow[],
  filterIds?: Set<number>
): Promise<PlanTaskView[]> {
  // 同一事务连接上顺序执行，避免并发查询告警
  const assigneeRes = await client.query<PlanAssigneeRow>(
    `SELECT pa.*, u.username, u.display_name
     FROM plan_task_assignees pa
     JOIN users u ON u.id = pa.user_id
     WHERE pa.plan_id = $1
     ORDER BY pa.id`,
    [planId]
  );
  const deliverableRes = await client.query<PlanDeliverableRow>(
    'SELECT * FROM plan_task_deliverables WHERE plan_id = $1 ORDER BY task_id, sort_order, id',
    [planId]
  );
  const linkRes = await client.query<PlanTaskLinkRow>(
    'SELECT * FROM plan_task_links WHERE plan_id = $1 ORDER BY task_id, sort_order, id',
    [planId]
  );
  const views = buildTaskTree(rows, assigneeRes.rows, deliverableRes.rows, linkRes.rows);
  return filterIds ? views.filter((v) => filterIds.has(v.id)) : views;
}

/** 对比结构快照，收集受影响任务 ID（结构、排序、WBS、深度任一变化） */
function collectAffectedIds(
  before: Map<number, TaskStructureSnapshot>,
  rows: PlanTaskRow[],
  wbs: Map<number, { wbsCode: string; depth: number }>,
  extraIds: number[] = []
): Set<number> {
  const ids = new Set<number>(extraIds);
  for (const row of rows) {
    const prev = before.get(row.id);
    const current = wbs.get(row.id);
    if (
      !prev ||
      !current ||
      prev.parentId !== row.parent_id ||
      Math.abs(prev.sortOrder - Number(row.sort_order)) > 1e-9 ||
      prev.wbsCode !== current.wbsCode ||
      prev.depth !== current.depth
    ) {
      ids.add(row.id);
    }
  }
  return ids;
}

/** 收集任务自身及全部后代 ID */
function collectSubtreeIds(rows: PlanTaskRow[], rootId: number): Set<number> {
  const children = new Map<number | null, number[]>();
  for (const row of rows) {
    const list = children.get(row.parent_id);
    if (list) list.push(row.id);
    else children.set(row.parent_id, [row.id]);
  }
  const result = new Set<number>([rootId]);
  const stack = [rootId];
  while (stack.length > 0) {
    const id = stack.pop() as number;
    for (const childId of children.get(id) || []) {
      if (!result.has(childId)) {
        result.add(childId);
        stack.push(childId);
      }
    }
  }
  return result;
}

/**
 * 计算插入位置的排序值：取相邻两条中值；间隔过小时对该同级按 STEP 重排再取中值。
 * siblings 不含待插入任务，insertIndex 为插入后在 siblings 中的下标。
 */
async function computeOrderForPosition(
  client: PoolClient,
  siblings: PlanTaskRow[],
  insertIndex: number
): Promise<number> {
  const prev = insertIndex > 0 ? Number(siblings[insertIndex - 1].sort_order) : null;
  const next = insertIndex < siblings.length ? Number(siblings[insertIndex].sort_order) : null;

  if (prev === null && next === null) return SORT_STEP;
  if (prev === null) return (next as number) - SORT_STEP;
  if (next === null) return prev + SORT_STEP;
  if (next - prev > SORT_MIN_GAP * 2) return (prev + next) / 2;

  const ids: number[] = [];
  const orders: number[] = [];
  for (let i = 0; i < siblings.length; i += 1) {
    const value = (i + 1) * SORT_STEP;
    siblings[i].sort_order = value;
    ids.push(siblings[i].id);
    orders.push(value);
  }
  if (ids.length > 0) {
    await client.query(
      `UPDATE plan_tasks t
       SET sort_order = v.sort_order::numeric
       FROM (
         SELECT unnest($1::int[]) AS id, unnest($2::numeric[]) AS sort_order
       ) v
       WHERE t.id = v.id`,
      [ids, orders]
    );
  }
  const newPrev = Number(siblings[insertIndex - 1].sort_order);
  const newNext = Number(siblings[insertIndex].sort_order);
  return (newPrev + newNext) / 2;
}

/**
 * 新增任务/子任务/插入任务
 * - parentId 省略时按 beforeTaskId/afterTaskId 推导父级；
 * - 无参考任务时追加到目标父级末尾；
 * - 事务内校验版本、写入任务、重算 WBS 并返回受影响任务。
 */
export async function createPlanTask(
  projectId: number,
  userId: number,
  input: CreatePlanTaskInput
): Promise<PlanTaskMutationResult> {
  const plan = await getOrCreatePlan(projectId, userId);
  if (!plan) return { status: 'not_found', message: '项目不存在' };

  return withTransaction(async (client) => {
    const locked = await lockPlan(client, projectId);
    if (!locked) return { status: 'not_found', message: '项目不存在' };
    if (locked.version !== input.baseVersion) {
      return { status: 'conflict', version: locked.version };
    }

    const beforeRows = await loadTaskRows(client, locked.id);
    const before = snapshotTaskStructure(beforeRows);
    const byId = new Map(beforeRows.map((row) => [row.id, row]));

    let parentId: number | null = input.parentId === undefined ? null : input.parentId;
    if (parentId !== null && !byId.has(parentId)) {
      return { status: 'invalid', message: '父任务不存在' };
    }

    const refId = input.beforeTaskId ?? input.afterTaskId ?? null;
    if (refId !== null) {
      const ref = byId.get(refId);
      if (!ref) return { status: 'invalid', message: '参考任务不存在' };
      if (input.parentId === undefined) {
        parentId = ref.parent_id;
      } else if (parentId !== ref.parent_id) {
        return { status: 'invalid', message: '参考任务与父任务不属于同一层级' };
      }
    }

    const siblings = sortSiblings(beforeRows.filter((row) => row.parent_id === parentId));
    let insertIndex = siblings.length;
    if (input.beforeTaskId !== null && input.beforeTaskId !== undefined) {
      insertIndex = siblings.findIndex((row) => row.id === input.beforeTaskId);
    } else if (input.afterTaskId !== null && input.afterTaskId !== undefined) {
      const index = siblings.findIndex((row) => row.id === input.afterTaskId);
      insertIndex = index < 0 ? -1 : index + 1;
    }
    if (insertIndex < 0) return { status: 'invalid', message: '参考任务不存在或不属于目标层级' };

    const sortOrder = await computeOrderForPosition(client, siblings, insertIndex);
    const taskType = input.taskType ?? 'task';
    const durationDays = taskType === 'milestone' ? 0 : input.durationDays ?? 1;

    const insertRes = await client.query<PlanTaskRow>(
      `INSERT INTO plan_tasks
         (plan_id, project_id, parent_id, sort_order, name, task_type, start_date, end_date,
          duration_days, progress, priority, schedule_mode, notes, cell_styles, custom_fields, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::jsonb, $15::jsonb, $16)
       RETURNING *`,
      [
        locked.id,
        projectId,
        parentId,
        sortOrder,
        input.name,
        taskType,
        input.startDate ?? null,
        input.endDate ?? null,
        durationDays,
        input.progress ?? 0,
        input.priority ?? 'normal',
        input.scheduleMode ?? 'auto',
        input.notes ?? null,
        JSON.stringify(input.cellStyles ?? {}),
        JSON.stringify(input.customFields ?? {}),
        userId,
      ]
    );
    const created = insertRes.rows[0];
    const version = await bumpPlanVersion(client, locked.id);

    const { rows, wbs } = await recalcAndPersistTree(client, locked.id);
    const affectedIds = collectAffectedIds(before, rows, wbs, [created.id]);
    const affectedTasks = await loadTaskViews(client, locked.id, rows, affectedIds);
    const task = affectedTasks.find((item) => item.id === created.id) || null;

    return { status: 'ok', version, task, affectedTasks };
  });
}

/** 更新任务字段 / 备注 / 里程碑 / 单元格样式 / 自定义字段（不改层级） */
export async function updatePlanTask(
  projectId: number,
  userId: number,
  taskId: number,
  input: UpdatePlanTaskInput
): Promise<PlanTaskMutationResult> {
  const plan = await getOrCreatePlan(projectId, userId);
  if (!plan) return { status: 'not_found', message: '项目不存在' };

  return withTransaction(async (client) => {
    const locked = await lockPlan(client, projectId);
    if (!locked) return { status: 'not_found', message: '项目不存在' };
    if (locked.version !== input.baseVersion) {
      return { status: 'conflict', version: locked.version };
    }

    const beforeRows = await loadTaskRows(client, locked.id);
    const before = snapshotTaskStructure(beforeRows);
    const current = beforeRows.find((row) => row.id === taskId);
    if (!current) {
      return { status: 'not_found', message: '任务不存在' };
    }

    const calendar = locked.calendar || {};
    const currentStart = toDateStr(current.start_date);
    const currentEnd = toDateStr(current.end_date);
    const isMilestone = (input.taskType ?? current.task_type) === 'milestone';

    // 日期与工期保持一致：改日期按工作日历（含首尾）重算工期，改工期按开始日期顺推结束日期
    let nextStart = input.startDate;
    let nextEnd = input.endDate;
    let nextDuration = input.durationDays;

    if (isMilestone) {
      if (input.taskType !== undefined || input.durationDays !== undefined) nextDuration = 0;
    } else if (input.startDate !== undefined || input.endDate !== undefined) {
      const effectiveStart = input.startDate !== undefined ? input.startDate : currentStart;
      const effectiveEnd = input.endDate !== undefined ? input.endDate : currentEnd;
      if (effectiveStart && effectiveEnd) {
        if (effectiveEnd < effectiveStart) {
          return { status: 'invalid', message: '结束日期不能早于开始日期' };
        }
        // 显式传工期时以工期为准（甘特拖拽会同时提交起止与工期）
        if (input.durationDays === undefined) {
          nextDuration = countWorkdays(effectiveStart, effectiveEnd, calendar);
        }
      }
    } else if (input.durationDays !== undefined) {
      if (currentStart) {
        nextEnd = endDateFromStart(currentStart, input.durationDays, calendar);
      } else if (currentEnd) {
        nextStart = startDateFromEnd(currentEnd, input.durationDays, calendar);
      }
    }

    const sets: string[] = [];
    const params: any[] = [];
    const push = (column: string, value: any, cast = '') => {
      params.push(value);
      sets.push(`${column} = $${params.length}${cast}`);
    };

    if (input.name !== undefined) push('name', input.name);
    if (input.taskType !== undefined) push('task_type', input.taskType);
    if (nextStart !== undefined) push('start_date', nextStart, '::date');
    if (nextEnd !== undefined) push('end_date', nextEnd, '::date');
    if (nextDuration !== undefined) push('duration_days', nextDuration);
    if (input.progress !== undefined) push('progress', input.progress);
    if (input.priority !== undefined) push('priority', input.priority);
    if (input.scheduleMode !== undefined) push('schedule_mode', input.scheduleMode);
    if (input.isCollapsed !== undefined) push('is_collapsed', input.isCollapsed);
    if (input.notes !== undefined) push('notes', input.notes);
    if (input.cellStyles !== undefined) push('cell_styles', JSON.stringify(input.cellStyles), '::jsonb');
    if (input.customFields !== undefined) push('custom_fields', JSON.stringify(input.customFields), '::jsonb');

    sets.push('updated_at = NOW()');
    params.push(taskId);

    await client.query(
      `UPDATE plan_tasks SET ${sets.join(', ')} WHERE id = $${params.length}`,
      params
    );
    const version = await bumpPlanVersion(client, locked.id);

    const { rows, wbs } = await recalcAndPersistTree(client, locked.id);
    const affectedIds = collectAffectedIds(before, rows, wbs, [taskId]);
    let affectedTasks = await loadTaskViews(client, locked.id, rows, affectedIds);

    // 日期/工期/排期模式变化后按依赖重排：本次改期任务作为锚点，后序自动任务顺延
    const schedulingChanged =
      input.startDate !== undefined ||
      input.endDate !== undefined ||
      input.durationDays !== undefined ||
      input.taskType !== undefined ||
      input.scheduleMode !== undefined;
    let warnings: PlanScheduleWarning[] | undefined;
    let projectStartDate: string | null | undefined;
    let projectEndDate: string | null | undefined;

    if (schedulingChanged) {
      const dependencies = await loadDependencyRows(client, locked.id);
      const scheduleMode = input.scheduleMode ?? current.schedule_mode;
      const pinnedTaskIds =
        input.scheduleMode === undefined && input.taskType === undefined && scheduleMode === 'auto'
          ? [taskId]
          : [];
      const scheduled = await reschedulePlan(
        client,
        locked.id,
        calendar,
        dependencies,
        [taskId],
        pinnedTaskIds
      );
      const merged = new Map(affectedTasks.map((item) => [item.id, item]));
      for (const item of scheduled.affectedTasks) merged.set(item.id, item);
      affectedTasks = [...merged.values()];
      warnings = scheduled.warnings;
      projectStartDate = scheduled.projectStartDate;
      projectEndDate = scheduled.projectEndDate;
    }

    const task = affectedTasks.find((item) => item.id === taskId) || null;

    return {
      status: 'ok',
      version,
      task,
      affectedTasks,
      warnings,
      projectStartDate,
      projectEndDate,
    };
  });
}

/**
 * 删除任务及其子树（显式收集子树 ID 后删除，FK 级联兜底）
 */
export async function deletePlanTask(
  projectId: number,
  userId: number,
  taskId: number,
  baseVersion: number
): Promise<PlanTaskMutationResult> {
  const plan = await getOrCreatePlan(projectId, userId);
  if (!plan) return { status: 'not_found', message: '项目不存在' };

  return withTransaction(async (client) => {
    const locked = await lockPlan(client, projectId);
    if (!locked) return { status: 'not_found', message: '项目不存在' };
    if (locked.version !== baseVersion) {
      return { status: 'conflict', version: locked.version };
    }

    const beforeRows = await loadTaskRows(client, locked.id);
    const before = snapshotTaskStructure(beforeRows);
    if (!beforeRows.some((row) => row.id === taskId)) {
      return { status: 'not_found', message: '任务不存在' };
    }

    const subtreeIds = collectSubtreeIds(beforeRows, taskId);
    await client.query('DELETE FROM plan_tasks WHERE plan_id = $1 AND id = ANY($2::int[])', [
      locked.id,
      [...subtreeIds],
    ]);
    const version = await bumpPlanVersion(client, locked.id);

    const { rows, wbs } = await recalcAndPersistTree(client, locked.id);
    const affectedIds = collectAffectedIds(before, rows, wbs);
    const affectedTasks = await loadTaskViews(client, locked.id, rows, affectedIds);

    return { status: 'ok', version, task: null, affectedTasks, deletedTaskIds: [...subtreeIds] };
  });
}

/**
 * 调整任务层级与同级顺序
 * - 目标父级不能是任务自身或其后代（防止成环）；
 * - 分数排序，间隔过小时对该同级重排；
 * - 事务内重算 WBS 并返回受影响任务。
 */
export async function movePlanTask(
  projectId: number,
  userId: number,
  taskId: number,
  input: MovePlanTaskInput
): Promise<PlanTaskMutationResult> {
  const plan = await getOrCreatePlan(projectId, userId);
  if (!plan) return { status: 'not_found', message: '项目不存在' };

  return withTransaction(async (client) => {
    const locked = await lockPlan(client, projectId);
    if (!locked) return { status: 'not_found', message: '项目不存在' };
    if (locked.version !== input.baseVersion) {
      return { status: 'conflict', version: locked.version };
    }

    const beforeRows = await loadTaskRows(client, locked.id);
    const before = snapshotTaskStructure(beforeRows);
    const byId = new Map(beforeRows.map((row) => [row.id, row]));
    if (!byId.has(taskId)) return { status: 'not_found', message: '任务不存在' };

    const targetParentId = input.parentId;
    if (targetParentId !== null && !byId.has(targetParentId)) {
      return { status: 'invalid', message: '目标父任务不存在' };
    }
    const subtreeIds = collectSubtreeIds(beforeRows, taskId);
    if (targetParentId !== null && subtreeIds.has(targetParentId)) {
      return { status: 'invalid', message: '不能将任务移动到自身或其子任务下' };
    }

    const siblings = sortSiblings(
      beforeRows.filter((row) => row.parent_id === targetParentId && row.id !== taskId)
    );
    let insertIndex = siblings.length;
    if (input.beforeTaskId !== null && input.beforeTaskId !== undefined) {
      insertIndex = siblings.findIndex((row) => row.id === input.beforeTaskId);
    } else if (input.afterTaskId !== null && input.afterTaskId !== undefined) {
      const index = siblings.findIndex((row) => row.id === input.afterTaskId);
      insertIndex = index < 0 ? -1 : index + 1;
    }
    if (insertIndex < 0) {
      return { status: 'invalid', message: '参考任务不存在或不属于目标层级' };
    }

    const sortOrder = await computeOrderForPosition(client, siblings, insertIndex);
    await client.query(
      'UPDATE plan_tasks SET parent_id = $1, sort_order = $2, updated_at = NOW() WHERE id = $3',
      [targetParentId, sortOrder, taskId]
    );
    const version = await bumpPlanVersion(client, locked.id);

    const { rows, wbs } = await recalcAndPersistTree(client, locked.id);
    const affectedIds = collectAffectedIds(before, rows, wbs, [taskId]);
    const affectedTasks = await loadTaskViews(client, locked.id, rows, affectedIds);
    const task = affectedTasks.find((item) => item.id === taskId) || null;

    return { status: 'ok', version, task, affectedTasks };
  });
}

/** 获取列配置（计划级默认 + 当前用户覆盖），同时返回计划版本号 */
export async function getPlanColumns(
  projectId: number,
  userId: number
): Promise<{ version: number; columns: PlanColumnView[] } | null> {
  const plan = await getOrCreatePlan(projectId, userId);
  if (!plan) return null;
  const rows = await queryMany<PlanColumnRow>(
    `SELECT * FROM plan_columns
     WHERE plan_id = $1 AND (user_id IS NULL OR user_id = $2)
     ORDER BY sort_order, id`,
    [plan.id, userId]
  );
  return { version: plan.version, columns: mergeColumns(rows) };
}

/**
 * 批量保存列配置：scope=plan 写计划级默认，scope=user 写当前用户覆盖。
 * 保存为整组替换（先删同作用域行再插入）。
 */
export async function savePlanColumns(
  projectId: number,
  userId: number,
  input: SavePlanColumnsInput
): Promise<PlanColumnResult> {
  const plan = await getOrCreatePlan(projectId, userId);
  if (!plan) return { status: 'not_found' };

  return withTransaction(async (client) => {
    const locked = await lockPlan(client, projectId);
    if (!locked) return { status: 'not_found' };
    if (locked.version !== input.baseVersion) {
      return { status: 'conflict', version: locked.version };
    }

    const scopeUserId = input.scope === 'user' ? userId : null;
    if (scopeUserId === null) {
      await client.query('DELETE FROM plan_columns WHERE plan_id = $1 AND user_id IS NULL', [locked.id]);
    } else {
      await client.query('DELETE FROM plan_columns WHERE plan_id = $1 AND user_id = $2', [
        locked.id,
        scopeUserId,
      ]);
    }

    for (const column of input.columns) {
      await client.query(
        `INSERT INTO plan_columns
           (plan_id, user_id, column_key, label, visible, width, sort_order, is_custom, config)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)`,
        [
          locked.id,
          scopeUserId,
          column.columnKey,
          column.label ?? null,
          column.visible ?? true,
          column.width ?? 120,
          column.sortOrder ?? 0,
          column.isCustom ?? false,
          JSON.stringify(column.config ?? {}),
        ]
      );
    }

    // 个人级覆盖不改动计划全局版本，避免影响其他编辑者的乐观锁；
    // 计划级默认仍按原逻辑推进版本。
    const version = input.scope === 'user' ? locked.version : await bumpPlanVersion(client, locked.id);
    const { rows } = await client.query<PlanColumnRow>(
      `SELECT * FROM plan_columns
       WHERE plan_id = $1 AND (user_id IS NULL OR user_id = $2)
       ORDER BY sort_order, id`,
      [locked.id, userId]
    );
    return { status: 'ok', version, columns: mergeColumns(rows) };
  });
}

// ==================== 阶段 3：依赖关系与自动排期 ====================

/** 依赖写操作结果 */
export type PlanDependencyMutationResult =
  | {
      status: 'ok';
      version: number;
      dependency: PlanDependencyView | null;
      affectedTasks: PlanTaskView[];
      warnings: PlanScheduleWarning[];
      projectStartDate: string | null;
      projectEndDate: string | null;
      deletedDependencyId?: number;
    }
  | { status: 'conflict'; version: number }
  | { status: 'duplicate'; message: string }
  | { status: 'cycle'; cycle: number[]; message: string }
  | { status: 'not_found'; message: string }
  | { status: 'invalid'; message: string };

function mapDependencyRow(row: PlanDependencyRow): PlanDependencyView {
  return {
    id: row.id,
    predecessorId: row.predecessor_id,
    successorId: row.successor_id,
    depType: row.dep_type,
    lagDays: Math.trunc(Number(row.lag_days) || 0),
  };
}

async function loadDependencyRows(client: PoolClient, planId: number): Promise<PlanDependencyRow[]> {
  const { rows } = await client.query<PlanDependencyRow>(
    'SELECT * FROM plan_task_dependencies WHERE plan_id = $1 ORDER BY id',
    [planId]
  );
  return rows;
}

/**
 * DFS 查找 from → to 的有向路径（含首尾）
 * 返回 null 表示不可达；from===to 时返回 [from]
 */
function findDependencyPath(
  dependencies: PlanDependencyRow[],
  from: number,
  to: number
): number[] | null {
  if (from === to) return [from];
  const adjacency = new Map<number, number[]>();
  for (const dep of dependencies) {
    const list = adjacency.get(dep.predecessor_id);
    if (list) list.push(dep.successor_id);
    else adjacency.set(dep.predecessor_id, [dep.successor_id]);
  }

  const visited = new Set<number>([from]);
  const stack: Array<{ id: number; path: number[] }> = [{ id: from, path: [from] }];
  while (stack.length > 0) {
    const current = stack.pop() as { id: number; path: number[] };
    for (const next of adjacency.get(current.id) || []) {
      if (next === to) return [...current.path, next];
      if (!visited.has(next)) {
        visited.add(next);
        stack.push({ id: next, path: [...current.path, next] });
      }
    }
  }
  return null;
}

interface RescheduleOutput {
  affectedTasks: PlanTaskView[];
  warnings: PlanScheduleWarning[];
  projectStartDate: string | null;
  projectEndDate: string | null;
}

/**
 * 事务内执行自动排期并回写变更的日期/工期
 * extraIds 用于保证本次操作直接涉及的任务一定出现在 affectedTasks 中
 * pinnedTaskIds 为本次直接改期的任务（作为锚点，不参与日期重算，仅顺推后序任务）
 */
async function reschedulePlan(
  client: PoolClient,
  planId: number,
  calendar: Record<string, any>,
  dependencies: PlanDependencyRow[],
  extraIds: number[] = [],
  pinnedTaskIds: number[] = []
): Promise<RescheduleOutput> {
  const taskRows = await loadTaskRows(client, planId);
  const result = schedulePlan(taskRows, dependencies, calendar, { pinnedTaskIds });
  const changed = new Set(result.changedTaskIds);

  // 批量回写日期/工期（排期可能一次影响数千行）
  const ids: number[] = [];
  const starts: Array<string | null> = [];
  const ends: Array<string | null> = [];
  const durations: number[] = [];
  for (const task of result.tasks) {
    if (!changed.has(task.id)) continue;
    ids.push(task.id);
    starts.push(toDateStr(task.start_date));
    ends.push(toDateStr(task.end_date));
    durations.push(Number(task.duration_days));
  }
  if (ids.length > 0) {
    await client.query(
      `UPDATE plan_tasks t
       SET start_date = v.start_date::date,
           end_date = v.end_date::date,
           duration_days = v.duration_days::numeric,
           updated_at = NOW()
       FROM (
         SELECT unnest($1::int[]) AS id,
                unnest($2::date[]) AS start_date,
                unnest($3::date[]) AS end_date,
                unnest($4::numeric[]) AS duration_days
       ) v
       WHERE t.id = v.id`,
      [ids, starts, ends, durations]
    );
  }

  const affectedIds = new Set<number>([...result.changedTaskIds, ...extraIds]);
  const affectedTasks = await loadTaskViews(client, planId, result.tasks, affectedIds);

  // 将重排推导出的计划起止日期写回 project_plans，保证 GET 与页头展示一致；
  // 只更新这两个字段，计算值为空时保留原值，避免误改手工设置的信息。
  if (result.projectStartDate || result.projectEndDate) {
    await client.query(
      `UPDATE project_plans
       SET start_date = COALESCE($1::date, start_date),
           end_date = COALESCE($2::date, end_date),
           updated_at = NOW()
       WHERE id = $3`,
      [result.projectStartDate, result.projectEndDate, planId]
    );
  }

  return {
    affectedTasks,
    warnings: result.warnings,
    projectStartDate: result.projectStartDate,
    projectEndDate: result.projectEndDate,
  };
}

/** 获取计划全部依赖（含版本号）；项目不存在返回 null */
export async function getPlanDependencies(
  projectId: number,
  userId: number
): Promise<{ version: number; dependencies: PlanDependencyView[] } | null> {
  const plan = await getOrCreatePlan(projectId, userId);
  if (!plan) return null;
  const rows = await queryMany<PlanDependencyRow>(
    'SELECT * FROM plan_task_dependencies WHERE plan_id = $1 ORDER BY id',
    [plan.id]
  );
  return { version: plan.version, dependencies: rows.map(mapDependencyRow) };
}

/**
 * 计算项目计划关键路径（CPM，依赖 + 工期 + 工作日历）
 * 项目不存在返回 null；权限由控制器先行校验。
 */
export async function getPlanCriticalPath(
  projectId: number,
  userId: number
): Promise<CriticalPathResult | null> {
  const plan = await getOrCreatePlan(projectId, userId);
  if (!plan) return null;

  const [taskRows, dependencyRows] = await Promise.all([
    queryMany<PlanTaskRow>('SELECT * FROM plan_tasks WHERE plan_id = $1', [plan.id]),
    queryMany<PlanDependencyRow>(
      'SELECT * FROM plan_task_dependencies WHERE plan_id = $1 ORDER BY id',
      [plan.id]
    ),
  ]);
  return computeCriticalPath(taskRows, dependencyRows, plan.calendar || {});
}

/**
 * 新增依赖
 * - 前后置任务必须属于同一计划；
 * - 禁止自环（400）、重复依赖（409）、成环（409，返回环路径）；
 * - 写入后整体重排自动任务。
 */
export async function createPlanDependency(
  projectId: number,
  userId: number,
  input: CreatePlanDependencyInput
): Promise<PlanDependencyMutationResult> {
  const plan = await getOrCreatePlan(projectId, userId);
  if (!plan) return { status: 'not_found', message: '项目不存在' };

  return withTransaction(async (client) => {
    const locked = await lockPlan(client, projectId);
    if (!locked) return { status: 'not_found', message: '项目不存在' };
    if (locked.version !== input.baseVersion) {
      return { status: 'conflict', version: locked.version };
    }

    if (input.predecessorId === input.successorId) {
      return { status: 'invalid', message: '任务不能依赖自身' };
    }
    const taskRows = await loadTaskRows(client, locked.id);
    const taskIds = new Set(taskRows.map((row) => row.id));
    if (!taskIds.has(input.predecessorId) || !taskIds.has(input.successorId)) {
      return { status: 'invalid', message: '前置或后置任务不存在或不属于当前计划' };
    }

    const dependencies = await loadDependencyRows(client, locked.id);
    const duplicated = dependencies.some(
      (dep) =>
        dep.predecessor_id === input.predecessorId && dep.successor_id === input.successorId
    );
    if (duplicated) {
      return { status: 'duplicate', message: '该前置/后置依赖已存在' };
    }

    const path = findDependencyPath(dependencies, input.successorId, input.predecessorId);
    if (path) {
      const cycle = [input.predecessorId, ...path];
      return {
        status: 'cycle',
        cycle,
        message: `依赖成环：${cycle.join(' → ')}`,
      };
    }

    const insertRes = await client.query<PlanDependencyRow>(
      `INSERT INTO plan_task_dependencies
         (plan_id, predecessor_id, successor_id, dep_type, lag_days)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [locked.id, input.predecessorId, input.successorId, input.depType, input.lagDays]
    );
    const created = insertRes.rows[0];
    const nextDependencies = [...dependencies, created];

    const scheduled = await reschedulePlan(
      client,
      locked.id,
      locked.calendar || {},
      nextDependencies,
      [input.predecessorId, input.successorId]
    );
    const version = await bumpPlanVersion(client, locked.id);

    return {
      status: 'ok',
      version,
      dependency: mapDependencyRow(created),
      ...scheduled,
    };
  });
}

/** 修改依赖类型/延隔（不改变前后置任务，避免重新做环检测） */
export async function updatePlanDependency(
  projectId: number,
  userId: number,
  dependencyId: number,
  input: UpdatePlanDependencyInput
): Promise<PlanDependencyMutationResult> {
  const plan = await getOrCreatePlan(projectId, userId);
  if (!plan) return { status: 'not_found', message: '项目不存在' };

  return withTransaction(async (client) => {
    const locked = await lockPlan(client, projectId);
    if (!locked) return { status: 'not_found', message: '项目不存在' };
    if (locked.version !== input.baseVersion) {
      return { status: 'conflict', version: locked.version };
    }
    if (input.depType === undefined && input.lagDays === undefined) {
      return { status: 'invalid', message: '没有可更新的依赖字段' };
    }

    const dependencies = await loadDependencyRows(client, locked.id);
    const target = dependencies.find((dep) => dep.id === dependencyId);
    if (!target) return { status: 'not_found', message: '依赖不存在' };

    const updateRes = await client.query<PlanDependencyRow>(
      `UPDATE plan_task_dependencies SET
         dep_type = COALESCE($1::varchar, dep_type),
         lag_days = COALESCE($2::numeric, lag_days)
       WHERE id = $3 AND plan_id = $4
       RETURNING *`,
      [input.depType ?? null, input.lagDays ?? null, dependencyId, locked.id]
    );
    const updated = updateRes.rows[0];
    const nextDependencies = dependencies.map((dep) => (dep.id === dependencyId ? updated : dep));

    const scheduled = await reschedulePlan(
      client,
      locked.id,
      locked.calendar || {},
      nextDependencies,
      [updated.predecessor_id, updated.successor_id]
    );
    const version = await bumpPlanVersion(client, locked.id);

    return {
      status: 'ok',
      version,
      dependency: mapDependencyRow(updated),
      ...scheduled,
    };
  });
}

/** 删除依赖并重算自动任务日期 */
export async function deletePlanDependency(
  projectId: number,
  userId: number,
  dependencyId: number,
  baseVersion: number
): Promise<PlanDependencyMutationResult> {
  const plan = await getOrCreatePlan(projectId, userId);
  if (!plan) return { status: 'not_found', message: '项目不存在' };

  return withTransaction(async (client) => {
    const locked = await lockPlan(client, projectId);
    if (!locked) return { status: 'not_found', message: '项目不存在' };
    if (locked.version !== baseVersion) {
      return { status: 'conflict', version: locked.version };
    }

    const dependencies = await loadDependencyRows(client, locked.id);
    const target = dependencies.find((dep) => dep.id === dependencyId);
    if (!target) return { status: 'not_found', message: '依赖不存在' };

    await client.query('DELETE FROM plan_task_dependencies WHERE id = $1 AND plan_id = $2', [
      dependencyId,
      locked.id,
    ]);
    const nextDependencies = dependencies.filter((dep) => dep.id !== dependencyId);

    const scheduled = await reschedulePlan(
      client,
      locked.id,
      locked.calendar || {},
      nextDependencies,
      [target.predecessor_id, target.successor_id]
    );
    const version = await bumpPlanVersion(client, locked.id);

    return {
      status: 'ok',
      version,
      dependency: null,
      deletedDependencyId: dependencyId,
      ...scheduled,
    };
  });
}

// ==================== 阶段 4：资源分配 / 交付物 / 任务链接 ====================

/** 子资源（分配/交付物/链接）写操作结果 */
export type PlanTaskChildMutationResult<T> =
  | { status: 'ok'; version: number; entity: T; affectedTasks: PlanTaskView[] }
  | { status: 'conflict'; version: number }
  | { status: 'duplicate'; message: string }
  | { status: 'not_found'; message: string }
  | { status: 'invalid'; message: string };

/** 子资源列表查询结果 */
export type PlanTaskChildListResult<T> =
  | { status: 'ok'; version: number; items: T[] }
  | { status: 'not_found'; message: string };

/** 任务是否属于指定计划 */
async function taskExistsInPlan(
  client: PoolClient,
  planId: number,
  taskId: number
): Promise<boolean> {
  const { rows } = await client.query('SELECT 1 FROM plan_tasks WHERE id = $1 AND plan_id = $2', [
    taskId,
    planId,
  ]);
  return rows.length > 0;
}

/** 事务内按 ID 重新加载用户信息并映射为分配出参 */
async function loadAssigneeView(client: PoolClient, assigneeId: number): Promise<PlanAssigneeView> {
  const { rows } = await client.query<PlanAssigneeRow>(
    `SELECT pa.*, u.username, u.display_name
     FROM plan_task_assignees pa
     JOIN users u ON u.id = pa.user_id
     WHERE pa.id = $1`,
    [assigneeId]
  );
  return mapAssignee(rows[0]);
}

/** 事务内加载单个任务出参（含最新分配/交付物/链接） */
async function loadTaskViewById(
  client: PoolClient,
  planId: number,
  taskId: number
): Promise<PlanTaskView | null> {
  const rows = await loadTaskRows(client, planId);
  const views = await loadTaskViews(client, planId, rows, new Set([taskId]));
  return views.find((view) => view.id === taskId) || null;
}

/** 查询任务资源分配 */
export async function getPlanTaskAssignees(
  projectId: number,
  userId: number,
  taskId: number
): Promise<PlanTaskChildListResult<PlanAssigneeView>> {
  const plan = await getOrCreatePlan(projectId, userId);
  if (!plan) return { status: 'not_found', message: '项目不存在' };

  return withTransaction(async (client) => {
    if (!(await taskExistsInPlan(client, plan.id, taskId))) {
      return { status: 'not_found', message: '任务不存在' };
    }
    const { rows } = await client.query<PlanAssigneeRow>(
      `SELECT pa.*, u.username, u.display_name
       FROM plan_task_assignees pa
       JOIN users u ON u.id = pa.user_id
       WHERE pa.plan_id = $1 AND pa.task_id = $2
       ORDER BY pa.id`,
      [plan.id, taskId]
    );
    return { status: 'ok', version: plan.version, items: rows.map(mapAssignee) };
  });
}

/**
 * 新增任务资源分配
 * - userId 必须为项目成员（否则 invalid → 400）；
 * - 同一任务同一用户唯一（重复 → duplicate → 409）。
 */
export async function createPlanTaskAssignee(
  projectId: number,
  userId: number,
  taskId: number,
  input: CreatePlanAssigneeInput
): Promise<PlanTaskChildMutationResult<PlanAssigneeView>> {
  const plan = await getOrCreatePlan(projectId, userId);
  if (!plan) return { status: 'not_found', message: '项目不存在' };

  return withTransaction(async (client) => {
    const locked = await lockPlan(client, projectId);
    if (!locked) return { status: 'not_found', message: '项目不存在' };
    if (locked.version !== input.baseVersion) {
      return { status: 'conflict', version: locked.version };
    }
    if (!(await taskExistsInPlan(client, locked.id, taskId))) {
      return { status: 'not_found', message: '任务不存在' };
    }

    const member = await client.query(
      'SELECT 1 FROM project_members WHERE project_id = $1 AND user_id = $2',
      [projectId, input.userId]
    );
    if (member.rows.length === 0) {
      return { status: 'invalid', message: '该用户不是项目成员，无法分配' };
    }

    const duplicated = await client.query(
      'SELECT 1 FROM plan_task_assignees WHERE task_id = $1 AND user_id = $2',
      [taskId, input.userId]
    );
    if (duplicated.rows.length > 0) {
      return { status: 'duplicate', message: '该用户已分配到当前任务' };
    }

    const insertRes = await client.query<{ id: number }>(
      `INSERT INTO plan_task_assignees
         (plan_id, task_id, user_id, allocation_pct, planned_hours, role)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id`,
      [
        locked.id,
        taskId,
        input.userId,
        input.allocationPct ?? 100,
        input.plannedHours ?? null,
        input.role ?? null,
      ]
    );
    const assignee = await loadAssigneeView(client, insertRes.rows[0].id);
    const version = await bumpPlanVersion(client, locked.id);
    const task = await loadTaskViewById(client, locked.id, taskId);

    return { status: 'ok', version, entity: assignee, affectedTasks: task ? [task] : [] };
  });
}

/** 修改任务资源分配（投入比例/计划工时/角色） */
export async function updatePlanTaskAssignee(
  projectId: number,
  userId: number,
  taskId: number,
  assigneeId: number,
  input: UpdatePlanAssigneeInput
): Promise<PlanTaskChildMutationResult<PlanAssigneeView>> {
  const plan = await getOrCreatePlan(projectId, userId);
  if (!plan) return { status: 'not_found', message: '项目不存在' };

  return withTransaction(async (client) => {
    const locked = await lockPlan(client, projectId);
    if (!locked) return { status: 'not_found', message: '项目不存在' };
    if (locked.version !== input.baseVersion) {
      return { status: 'conflict', version: locked.version };
    }
    if (!(await taskExistsInPlan(client, locked.id, taskId))) {
      return { status: 'not_found', message: '任务不存在' };
    }

    const existing = await client.query(
      'SELECT 1 FROM plan_task_assignees WHERE id = $1 AND plan_id = $2 AND task_id = $3',
      [assigneeId, locked.id, taskId]
    );
    if (existing.rows.length === 0) {
      return { status: 'not_found', message: '资源分配不存在' };
    }

    const sets: string[] = [];
    const params: any[] = [];
    const push = (column: string, value: any) => {
      params.push(value);
      sets.push(`${column} = $${params.length}`);
    };
    if (input.allocationPct !== undefined) push('allocation_pct', input.allocationPct);
    if (input.plannedHours !== undefined) push('planned_hours', input.plannedHours);
    if (input.role !== undefined) push('role', input.role);
    if (sets.length === 0) {
      return { status: 'invalid', message: '没有可更新的资源分配字段' };
    }

    params.push(assigneeId);
    params.push(locked.id);
    await client.query(
      `UPDATE plan_task_assignees SET ${sets.join(', ')}
       WHERE id = $${params.length - 1} AND plan_id = $${params.length}`,
      params
    );

    const assignee = await loadAssigneeView(client, assigneeId);
    const version = await bumpPlanVersion(client, locked.id);
    const task = await loadTaskViewById(client, locked.id, taskId);

    return { status: 'ok', version, entity: assignee, affectedTasks: task ? [task] : [] };
  });
}

/** 删除任务资源分配 */
export async function deletePlanTaskAssignee(
  projectId: number,
  userId: number,
  taskId: number,
  assigneeId: number,
  baseVersion: number
): Promise<PlanTaskChildMutationResult<PlanAssigneeView>> {
  const plan = await getOrCreatePlan(projectId, userId);
  if (!plan) return { status: 'not_found', message: '项目不存在' };

  return withTransaction(async (client) => {
    const locked = await lockPlan(client, projectId);
    if (!locked) return { status: 'not_found', message: '项目不存在' };
    if (locked.version !== baseVersion) {
      return { status: 'conflict', version: locked.version };
    }
    if (!(await taskExistsInPlan(client, locked.id, taskId))) {
      return { status: 'not_found', message: '任务不存在' };
    }

    const existing = await client.query<PlanAssigneeRow>(
      `SELECT pa.*, u.username, u.display_name
       FROM plan_task_assignees pa
       JOIN users u ON u.id = pa.user_id
       WHERE pa.id = $1 AND pa.plan_id = $2 AND pa.task_id = $3`,
      [assigneeId, locked.id, taskId]
    );
    if (existing.rows.length === 0) {
      return { status: 'not_found', message: '资源分配不存在' };
    }

    await client.query('DELETE FROM plan_task_assignees WHERE id = $1 AND plan_id = $2', [
      assigneeId,
      locked.id,
    ]);
    const version = await bumpPlanVersion(client, locked.id);
    const task = await loadTaskViewById(client, locked.id, taskId);

    return {
      status: 'ok',
      version,
      entity: mapAssignee(existing.rows[0]),
      affectedTasks: task ? [task] : [],
    };
  });
}

/** 查询任务交付物 */
export async function getPlanTaskDeliverables(
  projectId: number,
  userId: number,
  taskId: number
): Promise<PlanTaskChildListResult<PlanDeliverableView>> {
  const plan = await getOrCreatePlan(projectId, userId);
  if (!plan) return { status: 'not_found', message: '项目不存在' };

  return withTransaction(async (client) => {
    if (!(await taskExistsInPlan(client, plan.id, taskId))) {
      return { status: 'not_found', message: '任务不存在' };
    }
    const { rows } = await client.query<PlanDeliverableRow>(
      `SELECT * FROM plan_task_deliverables
       WHERE plan_id = $1 AND task_id = $2
       ORDER BY sort_order, id`,
      [plan.id, taskId]
    );
    return { status: 'ok', version: plan.version, items: rows.map(mapDeliverable) };
  });
}

/** 新增交付物（仅名称/说明/排序，不做文件上传） */
export async function createPlanTaskDeliverable(
  projectId: number,
  userId: number,
  taskId: number,
  input: CreatePlanDeliverableInput
): Promise<PlanTaskChildMutationResult<PlanDeliverableView>> {
  const plan = await getOrCreatePlan(projectId, userId);
  if (!plan) return { status: 'not_found', message: '项目不存在' };

  return withTransaction(async (client) => {
    const locked = await lockPlan(client, projectId);
    if (!locked) return { status: 'not_found', message: '项目不存在' };
    if (locked.version !== input.baseVersion) {
      return { status: 'conflict', version: locked.version };
    }
    if (!(await taskExistsInPlan(client, locked.id, taskId))) {
      return { status: 'not_found', message: '任务不存在' };
    }

    const insertRes = await client.query<PlanDeliverableRow>(
      `INSERT INTO plan_task_deliverables (plan_id, task_id, name, description, sort_order)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [locked.id, taskId, input.name, input.description ?? null, input.sortOrder ?? 0]
    );
    const version = await bumpPlanVersion(client, locked.id);
    const task = await loadTaskViewById(client, locked.id, taskId);

    return {
      status: 'ok',
      version,
      entity: mapDeliverable(insertRes.rows[0]),
      affectedTasks: task ? [task] : [],
    };
  });
}

/** 修改交付物 */
export async function updatePlanTaskDeliverable(
  projectId: number,
  userId: number,
  deliverableId: number,
  input: UpdatePlanDeliverableInput
): Promise<PlanTaskChildMutationResult<PlanDeliverableView>> {
  const plan = await getOrCreatePlan(projectId, userId);
  if (!plan) return { status: 'not_found', message: '项目不存在' };

  return withTransaction(async (client) => {
    const locked = await lockPlan(client, projectId);
    if (!locked) return { status: 'not_found', message: '项目不存在' };
    if (locked.version !== input.baseVersion) {
      return { status: 'conflict', version: locked.version };
    }

    const existing = await client.query<PlanDeliverableRow>(
      'SELECT * FROM plan_task_deliverables WHERE id = $1 AND plan_id = $2',
      [deliverableId, locked.id]
    );
    if (existing.rows.length === 0) {
      return { status: 'not_found', message: '交付物不存在' };
    }

    const sets: string[] = [];
    const params: any[] = [];
    const push = (column: string, value: any) => {
      params.push(value);
      sets.push(`${column} = $${params.length}`);
    };
    if (input.name !== undefined) push('name', input.name);
    if (input.description !== undefined) push('description', input.description);
    if (input.sortOrder !== undefined) push('sort_order', input.sortOrder);
    if (sets.length === 0) {
      return { status: 'invalid', message: '没有可更新的交付物字段' };
    }

    params.push(deliverableId);
    params.push(locked.id);
    const updateRes = await client.query<PlanDeliverableRow>(
      `UPDATE plan_task_deliverables SET ${sets.join(', ')}
       WHERE id = $${params.length - 1} AND plan_id = $${params.length}
       RETURNING *`,
      params
    );
    const deliverable = mapDeliverable(updateRes.rows[0]);
    const version = await bumpPlanVersion(client, locked.id);
    const task = await loadTaskViewById(client, locked.id, existing.rows[0].task_id);

    return { status: 'ok', version, entity: deliverable, affectedTasks: task ? [task] : [] };
  });
}

/** 删除交付物 */
export async function deletePlanTaskDeliverable(
  projectId: number,
  userId: number,
  deliverableId: number,
  baseVersion: number
): Promise<PlanTaskChildMutationResult<PlanDeliverableView>> {
  const plan = await getOrCreatePlan(projectId, userId);
  if (!plan) return { status: 'not_found', message: '项目不存在' };

  return withTransaction(async (client) => {
    const locked = await lockPlan(client, projectId);
    if (!locked) return { status: 'not_found', message: '项目不存在' };
    if (locked.version !== baseVersion) {
      return { status: 'conflict', version: locked.version };
    }

    const existing = await client.query<PlanDeliverableRow>(
      'SELECT * FROM plan_task_deliverables WHERE id = $1 AND plan_id = $2',
      [deliverableId, locked.id]
    );
    if (existing.rows.length === 0) {
      return { status: 'not_found', message: '交付物不存在' };
    }

    await client.query('DELETE FROM plan_task_deliverables WHERE id = $1 AND plan_id = $2', [
      deliverableId,
      locked.id,
    ]);
    const version = await bumpPlanVersion(client, locked.id);
    const task = await loadTaskViewById(client, locked.id, existing.rows[0].task_id);

    return {
      status: 'ok',
      version,
      entity: mapDeliverable(existing.rows[0]),
      affectedTasks: task ? [task] : [],
    };
  });
}

/** 查询任务链接 */
export async function getPlanTaskLinks(
  projectId: number,
  userId: number,
  taskId: number
): Promise<PlanTaskChildListResult<PlanTaskLinkView>> {
  const plan = await getOrCreatePlan(projectId, userId);
  if (!plan) return { status: 'not_found', message: '项目不存在' };

  return withTransaction(async (client) => {
    if (!(await taskExistsInPlan(client, plan.id, taskId))) {
      return { status: 'not_found', message: '任务不存在' };
    }
    const { rows } = await client.query<PlanTaskLinkRow>(
      `SELECT * FROM plan_task_links
       WHERE plan_id = $1 AND task_id = $2
       ORDER BY sort_order, id`,
      [plan.id, taskId]
    );
    return { status: 'ok', version: plan.version, items: rows.map(mapLink) };
  });
}

/** 新增任务链接（http/https 校验在控制器完成） */
export async function createPlanTaskLink(
  projectId: number,
  userId: number,
  taskId: number,
  input: CreatePlanTaskLinkInput
): Promise<PlanTaskChildMutationResult<PlanTaskLinkView>> {
  const plan = await getOrCreatePlan(projectId, userId);
  if (!plan) return { status: 'not_found', message: '项目不存在' };

  return withTransaction(async (client) => {
    const locked = await lockPlan(client, projectId);
    if (!locked) return { status: 'not_found', message: '项目不存在' };
    if (locked.version !== input.baseVersion) {
      return { status: 'conflict', version: locked.version };
    }
    if (!(await taskExistsInPlan(client, locked.id, taskId))) {
      return { status: 'not_found', message: '任务不存在' };
    }

    const insertRes = await client.query<PlanTaskLinkRow>(
      `INSERT INTO plan_task_links (plan_id, task_id, title, url, link_type, sort_order)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING *`,
      [locked.id, taskId, input.title, input.url, input.linkType ?? 'hyperlink', input.sortOrder ?? 0]
    );
    const version = await bumpPlanVersion(client, locked.id);
    const task = await loadTaskViewById(client, locked.id, taskId);

    return {
      status: 'ok',
      version,
      entity: mapLink(insertRes.rows[0]),
      affectedTasks: task ? [task] : [],
    };
  });
}

/** 修改任务链接 */
export async function updatePlanTaskLink(
  projectId: number,
  userId: number,
  linkId: number,
  input: UpdatePlanTaskLinkInput
): Promise<PlanTaskChildMutationResult<PlanTaskLinkView>> {
  const plan = await getOrCreatePlan(projectId, userId);
  if (!plan) return { status: 'not_found', message: '项目不存在' };

  return withTransaction(async (client) => {
    const locked = await lockPlan(client, projectId);
    if (!locked) return { status: 'not_found', message: '项目不存在' };
    if (locked.version !== input.baseVersion) {
      return { status: 'conflict', version: locked.version };
    }

    const existing = await client.query<PlanTaskLinkRow>(
      'SELECT * FROM plan_task_links WHERE id = $1 AND plan_id = $2',
      [linkId, locked.id]
    );
    if (existing.rows.length === 0) {
      return { status: 'not_found', message: '链接不存在' };
    }

    const sets: string[] = [];
    const params: any[] = [];
    const push = (column: string, value: any) => {
      params.push(value);
      sets.push(`${column} = $${params.length}`);
    };
    if (input.title !== undefined) push('title', input.title);
    if (input.url !== undefined) push('url', input.url);
    if (input.linkType !== undefined) push('link_type', input.linkType);
    if (input.sortOrder !== undefined) push('sort_order', input.sortOrder);
    if (sets.length === 0) {
      return { status: 'invalid', message: '没有可更新的链接字段' };
    }

    params.push(linkId);
    params.push(locked.id);
    const updateRes = await client.query<PlanTaskLinkRow>(
      `UPDATE plan_task_links SET ${sets.join(', ')}
       WHERE id = $${params.length - 1} AND plan_id = $${params.length}
       RETURNING *`,
      params
    );
    const link = mapLink(updateRes.rows[0]);
    const version = await bumpPlanVersion(client, locked.id);
    const task = await loadTaskViewById(client, locked.id, existing.rows[0].task_id);

    return { status: 'ok', version, entity: link, affectedTasks: task ? [task] : [] };
  });
}

/** 删除任务链接 */
export async function deletePlanTaskLink(
  projectId: number,
  userId: number,
  linkId: number,
  baseVersion: number
): Promise<PlanTaskChildMutationResult<PlanTaskLinkView>> {
  const plan = await getOrCreatePlan(projectId, userId);
  if (!plan) return { status: 'not_found', message: '项目不存在' };

  return withTransaction(async (client) => {
    const locked = await lockPlan(client, projectId);
    if (!locked) return { status: 'not_found', message: '项目不存在' };
    if (locked.version !== baseVersion) {
      return { status: 'conflict', version: locked.version };
    }

    const existing = await client.query<PlanTaskLinkRow>(
      'SELECT * FROM plan_task_links WHERE id = $1 AND plan_id = $2',
      [linkId, locked.id]
    );
    if (existing.rows.length === 0) {
      return { status: 'not_found', message: '链接不存在' };
    }

    await client.query('DELETE FROM plan_task_links WHERE id = $1 AND plan_id = $2', [
      linkId,
      locked.id,
    ]);
    const version = await bumpPlanVersion(client, locked.id);
    const task = await loadTaskViewById(client, locked.id, existing.rows[0].task_id);

    return {
      status: 'ok',
      version,
      entity: mapLink(existing.rows[0]),
      affectedTasks: task ? [task] : [],
    };
  });
}
