/**
 * 项目计划免登录分享服务（阶段 8）
 *
 * 设计要点：
 * - 分享表 `plan_shares` 已存在且不改表结构：name / scope / maxViews / enabled
 *   全部存入 `options` JSONB（方案第 4.2.8 节约定的扩展字段）。
 * - 密码使用 bcrypt 哈希；无密码分享的 password_hash 存空字符串。
 * - 分享链接 token 使用 crypto 32 字节随机数（base64url，43 字符）。
 * - 解锁后签发短期 JWT 票据（scope=plan_share，默认 2 小时且不超过分享有效期）。
 * - 连续失败 5 次锁定 15 分钟；过期/停用/超访问次数统一视为失效（不向公开接口暴露细节）。
 * - 公开数据按 scope 白名单脱敏，只返回任务/日期/进度/依赖/里程碑等允许字段。
 */
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { queryMany, queryOne } from '../config/db';
import { env } from '../config/env';
import {
  PlanAssigneeRow,
  PlanColumnRow,
  PlanDeliverableRow,
  PlanDependencyRow,
  PlanTaskRow,
  PlanTaskView,
} from '../types';
import { buildTaskTree, getOrCreatePlan } from './plan.service';

/** 展示范围白名单 */
export interface PlanShareScope {
  showNotes: boolean;
  showAssignees: boolean;
  showDeliverables: boolean;
  showDependencies: boolean;
}

/** 分享选项（存于 plan_shares.options） */
export interface PlanShareOptions {
  name: string;
  scope: PlanShareScope;
  maxViews: number | null;
  enabled: boolean;
}

/** 分享表行 */
interface PlanShareRow {
  id: number;
  plan_id: number;
  token: string;
  password_hash: string;
  expires_at: Date | string;
  options: Record<string, unknown> | null;
  failed_attempts: number;
  locked_until: Date | string | null;
  revoked_at: Date | string | null;
  last_accessed_at: Date | string | null;
  access_count: number;
  created_by: number | null;
  created_at: Date | string;
}

/** 分享 + 计划/项目信息 */
interface PlanShareJoinedRow extends PlanShareRow {
  plan_name: string;
  plan_description: string | null;
  plan_start_date: Date | string | null;
  plan_end_date: Date | string | null;
  project_id: number;
  project_name: string;
  creator_name?: string | null;
}

/** 公开接口统一失效提示（不区分 token 不存在 / 过期 / 停用） */
export const PLAN_SHARE_INVALID_MESSAGE = '分享链接无效或已失效';

const DEFAULT_SCOPE: PlanShareScope = {
  showNotes: false,
  showAssignees: true,
  showDeliverables: true,
  showDependencies: true,
};

const MAX_FAILED_ATTEMPTS = 5;
const LOCK_MINUTES = 15;
const TICKET_TTL_SECONDS = 2 * 60 * 60;
const TICKET_SECRET = `${env.jwt.secret}:plan-share-ticket`;
const DEFAULT_EXPIRES_DAYS = 7;

/** 分享状态：有效 / 过期 / 已停用 */
export type PlanShareStatus = 'valid' | 'expired' | 'disabled';

export interface PlanShareSummary {
  id: number;
  name: string;
  token: string;
  status: PlanShareStatus;
  statusText: string;
  hasPassword: boolean;
  scope: PlanShareScope;
  maxViews: number | null;
  accessCount: number;
  expiresAt: string;
  createdAt: string;
  lastAccessedAt: string | null;
  createdBy: string | null;
}

export type ShareMutationResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: 'bad_request' | 'not_found' | 'revoked'; message: string };

export interface CreatePlanShareInput {
  name?: unknown;
  password?: unknown;
  expiresAt?: unknown;
  scope?: unknown;
  maxViews?: unknown;
}

export interface UpdatePlanShareInput {
  name?: unknown;
  password?: unknown;
  expiresAt?: unknown;
  scope?: unknown;
  maxViews?: unknown;
  enabled?: unknown;
}

/** 生成高熵 URL 安全 token（32 字节随机数 → 43 字符 base64url） */
export function generateShareToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 从 JSONB 中解析分享选项（容错，缺省使用默认值） */
function normalizeOptions(raw: unknown): PlanShareOptions {
  const obj = isPlainObject(raw) ? raw : {};
  const rawScope = isPlainObject(obj.scope) ? obj.scope : {};
  return {
    name: typeof obj.name === 'string' ? obj.name : '',
    scope: {
      showNotes:
        typeof rawScope.showNotes === 'boolean' ? rawScope.showNotes : DEFAULT_SCOPE.showNotes,
      showAssignees:
        typeof rawScope.showAssignees === 'boolean'
          ? rawScope.showAssignees
          : DEFAULT_SCOPE.showAssignees,
      showDeliverables:
        typeof rawScope.showDeliverables === 'boolean'
          ? rawScope.showDeliverables
          : DEFAULT_SCOPE.showDeliverables,
      showDependencies:
        typeof rawScope.showDependencies === 'boolean'
          ? rawScope.showDependencies
          : DEFAULT_SCOPE.showDependencies,
    },
    maxViews:
      typeof obj.maxViews === 'number' && Number.isInteger(obj.maxViews) && obj.maxViews > 0
        ? obj.maxViews
        : null,
    enabled: obj.enabled !== false,
  };
}

/** 合并前端提交的展示范围；存在非法值返回 null */
function parseScopePatch(input: unknown, base: PlanShareScope): PlanShareScope | null {
  if (input === undefined) return base;
  if (!isPlainObject(input)) return null;
  const next: PlanShareScope = { ...base };
  const keys: (keyof PlanShareScope)[] = [
    'showNotes',
    'showAssignees',
    'showDeliverables',
    'showDependencies',
  ];
  for (const key of keys) {
    if (input[key] === undefined) continue;
    if (typeof input[key] !== 'boolean') return null;
    next[key] = input[key] as boolean;
  }
  return next;
}

/** 解析名称：必填、去空格、长度 1-100 */
function parseName(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const name = input.trim();
  if (!name || name.length > 100) return null;
  return name;
}

/** 解析有效期：必须晚于当前时间 */
function parseExpiresAt(input: unknown): Date | null {
  if (typeof input !== 'string' && typeof input !== 'number') return null;
  const date = new Date(input);
  if (Number.isNaN(date.getTime())) return null;
  if (date.getTime() <= Date.now()) return null;
  return date;
}

/** 校验密码明文：非空且不超过 bcrypt 72 字节上限 */
function parsePassword(input: unknown): string | null | undefined {
  if (input === undefined) return undefined; // 不修改
  if (input === null || input === '') return null; // 清除密码
  if (typeof input !== 'string') return undefined;
  if (!input || Buffer.byteLength(input, 'utf8') > 72) return undefined;
  return input;
}

/** 解析最大访问次数：undefined 不修改，null 清除，正整数设置 */
function parseMaxViews(input: unknown): number | null | undefined {
  if (input === undefined) return undefined;
  if (input === null) return null;
  if (typeof input === 'number' && Number.isInteger(input) && input > 0) return input;
  return undefined;
}

function toIso(value: Date | string | null): string | null {
  if (value === null) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function toDateStr(value: Date | string | null): string | null {
  if (!value) return null;
  if (value instanceof Date) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, '0');
    const d = String(value.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return String(value).slice(0, 10);
}

/** 是否需要密码（以 password_hash 是否有值为准） */
function requiresPassword(row: PlanShareRow): boolean {
  return !!row.password_hash;
}

/** 计算分享状态；maxViews 用尽视为不可用 */
function computeStatus(row: PlanShareRow, options: PlanShareOptions): PlanShareStatus {
  if (row.revoked_at || !options.enabled) return 'disabled';
  if (new Date(row.expires_at).getTime() <= Date.now()) return 'expired';
  if (options.maxViews !== null && row.access_count >= options.maxViews) return 'disabled';
  return 'valid';
}

function describeStatus(row: PlanShareRow, options: PlanShareOptions, status: PlanShareStatus): string {
  if (status === 'valid') return '有效';
  if (status === 'expired') return '过期';
  if (row.revoked_at || !options.enabled) return '已停用';
  return '已达访问上限';
}

function toSummary(row: PlanShareJoinedRow): PlanShareSummary {
  const options = normalizeOptions(row.options);
  const status = computeStatus(row, options);
  return {
    id: row.id,
    name: options.name || row.plan_name,
    token: row.token,
    status,
    statusText: describeStatus(row, options, status),
    hasPassword: requiresPassword(row),
    scope: options.scope,
    maxViews: options.maxViews,
    accessCount: row.access_count,
    expiresAt: toIso(row.expires_at) as string,
    createdAt: toIso(row.created_at) as string,
    lastAccessedAt: toIso(row.last_accessed_at),
    createdBy: row.creator_name || null,
  };
}

/** 按 token 查询分享（含计划/项目信息） */
async function getShareByToken(token: string): Promise<PlanShareJoinedRow | null> {
  return queryOne<PlanShareJoinedRow>(
    `SELECT s.*,
            p.name        AS plan_name,
            p.description AS plan_description,
            p.start_date  AS plan_start_date,
            p.end_date    AS plan_end_date,
            p.project_id  AS project_id,
            pr.name       AS project_name
     FROM plan_shares s
     JOIN project_plans p ON p.id = s.plan_id
     JOIN projects pr ON pr.id = p.project_id
     WHERE s.token = $1`,
    [token]
  );
}

/** 校验分享当前是否可访问 */
function isShareAccessible(row: PlanShareJoinedRow, options: PlanShareOptions): boolean {
  return computeStatus(row, options) === 'valid';
}

/**
 * 创建分享
 */
export async function createPlanShare(
  projectId: number,
  userId: number,
  input: CreatePlanShareInput
): Promise<ShareMutationResult<PlanShareSummary>> {
  const name = parseName(input.name);
  if (!name) {
    return { ok: false, error: 'bad_request', message: '分享名称必填，且长度不能超过 100 个字符' };
  }

  const password = parsePassword(input.password);
  if (password === undefined && input.password !== undefined) {
    return { ok: false, error: 'bad_request', message: '密码格式不正确' };
  }

  let expiresAt: Date;
  if (input.expiresAt === undefined || input.expiresAt === null || input.expiresAt === '') {
    expiresAt = new Date(Date.now() + DEFAULT_EXPIRES_DAYS * 24 * 60 * 60 * 1000);
  } else {
    const parsed = parseExpiresAt(input.expiresAt);
    if (!parsed) {
      return { ok: false, error: 'bad_request', message: '有效期必须晚于当前时间' };
    }
    expiresAt = parsed;
  }

  const scope = parseScopePatch(input.scope, DEFAULT_SCOPE);
  if (!scope) {
    return { ok: false, error: 'bad_request', message: '展示范围参数不正确' };
  }

  let maxViews: number | null = null;
  if (input.maxViews !== undefined && input.maxViews !== null) {
    const parsed = parseMaxViews(input.maxViews);
    if (parsed === undefined) {
      return { ok: false, error: 'bad_request', message: '最大访问次数必须为正整数' };
    }
    maxViews = parsed;
  }

  const plan = await getOrCreatePlan(projectId, userId);
  if (!plan) {
    return { ok: false, error: 'not_found', message: '项目不存在' };
  }

  const options: PlanShareOptions = { name, scope, maxViews, enabled: true };
  const passwordHash = password ? await bcrypt.hash(password, 10) : '';

  let created: PlanShareRow | null = null;
  for (let attempt = 0; attempt < 3 && !created; attempt += 1) {
    try {
      created = await queryOne<PlanShareRow>(
        `INSERT INTO plan_shares (plan_id, token, password_hash, expires_at, options, created_by)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING *`,
        [plan.id, generateShareToken(), passwordHash, expiresAt, JSON.stringify(options), userId]
      );
    } catch (err) {
      // token 唯一冲突：重新生成（概率极低）
      if ((err as { code?: string }).code !== '23505') throw err;
    }
  }
  if (!created) {
    return { ok: false, error: 'bad_request', message: '创建分享失败，请重试' };
  }

  const summary = toSummary({
    ...created,
    plan_name: plan.name,
    plan_description: plan.description,
    plan_start_date: plan.start_date,
    plan_end_date: plan.end_date,
    project_id: projectId,
    project_name: '',
  });
  return { ok: true, data: summary };
}

/** 分享列表（不含已删除/软撤销记录） */
export async function listPlanShares(projectId: number): Promise<PlanShareSummary[]> {
  const rows = await queryMany<PlanShareJoinedRow>(
    `SELECT s.*,
            p.name AS plan_name,
            p.description AS plan_description,
            p.start_date AS plan_start_date,
            p.end_date AS plan_end_date,
            p.project_id AS project_id,
            pr.name AS project_name,
            u.display_name AS creator_name
     FROM plan_shares s
     JOIN project_plans p ON p.id = s.plan_id
     JOIN projects pr ON pr.id = p.project_id
     LEFT JOIN users u ON u.id = s.created_by
     WHERE p.project_id = $1 AND s.revoked_at IS NULL
     ORDER BY s.created_at DESC, s.id DESC`,
    [projectId]
  );
  return rows.map(toSummary);
}

/** 更新分享 */
export async function updatePlanShare(
  projectId: number,
  shareId: number,
  input: UpdatePlanShareInput
): Promise<ShareMutationResult<PlanShareSummary>> {
  const row = await queryOne<PlanShareJoinedRow>(
    `SELECT s.*,
            p.name AS plan_name,
            p.description AS plan_description,
            p.start_date AS plan_start_date,
            p.end_date AS plan_end_date,
            p.project_id AS project_id,
            pr.name AS project_name,
            u.display_name AS creator_name
     FROM plan_shares s
     JOIN project_plans p ON p.id = s.plan_id
     JOIN projects pr ON pr.id = p.project_id
     LEFT JOIN users u ON u.id = s.created_by
     WHERE s.id = $1 AND p.project_id = $2`,
    [shareId, projectId]
  );
  if (!row) {
    return { ok: false, error: 'not_found', message: '分享不存在' };
  }
  if (row.revoked_at) {
    return { ok: false, error: 'revoked', message: '分享已停用或删除' };
  }

  const current = normalizeOptions(row.options);
  let name = current.name || row.plan_name;
  if (input.name !== undefined) {
    const parsed = parseName(input.name);
    if (!parsed) {
      return { ok: false, error: 'bad_request', message: '分享名称必填，且长度不能超过 100 个字符' };
    }
    name = parsed;
  }

  const scope = parseScopePatch(input.scope, current.scope);
  if (!scope) {
    return { ok: false, error: 'bad_request', message: '展示范围参数不正确' };
  }

  let maxViews = current.maxViews;
  if (input.maxViews !== undefined) {
    const parsed = parseMaxViews(input.maxViews);
    if (parsed === undefined) {
      return { ok: false, error: 'bad_request', message: '最大访问次数必须为正整数' };
    }
    maxViews = parsed;
  }

  let enabled = current.enabled;
  if (input.enabled !== undefined) {
    if (typeof input.enabled !== 'boolean') {
      return { ok: false, error: 'bad_request', message: '启停用参数不正确' };
    }
    enabled = input.enabled;
  }

  let expiresAt: Date | null = null;
  if (input.expiresAt !== undefined) {
    const parsed = parseExpiresAt(input.expiresAt);
    if (!parsed) {
      return { ok: false, error: 'bad_request', message: '有效期必须晚于当前时间' };
    }
    expiresAt = parsed;
  }

  const password = parsePassword(input.password);
  if (password === undefined && input.password !== undefined) {
    return { ok: false, error: 'bad_request', message: '密码格式不正确' };
  }

  const options: PlanShareOptions = { name, scope, maxViews, enabled };

  let updated: PlanShareRow | null;
  if (password !== undefined) {
    const passwordHash = password ? await bcrypt.hash(password, 10) : '';
    updated = await queryOne<PlanShareRow>(
      `UPDATE plan_shares
       SET options = $1,
           password_hash = $2,
           expires_at = COALESCE($3, expires_at),
           failed_attempts = 0,
           locked_until = NULL
       WHERE id = $4
       RETURNING *`,
      [JSON.stringify(options), passwordHash, expiresAt, shareId]
    );
  } else {
    updated = await queryOne<PlanShareRow>(
      `UPDATE plan_shares
       SET options = $1,
           expires_at = COALESCE($2, expires_at)
       WHERE id = $3
       RETURNING *`,
      [JSON.stringify(options), expiresAt, shareId]
    );
  }
  if (!updated) {
    return { ok: false, error: 'not_found', message: '分享不存在' };
  }

  return {
    ok: true,
    data: toSummary({
      ...updated,
      plan_name: row.plan_name,
      plan_description: row.plan_description,
      plan_start_date: row.plan_start_date,
      plan_end_date: row.plan_end_date,
      project_id: row.project_id,
      project_name: row.project_name,
      creator_name: row.creator_name,
    }),
  };
}

/** 删除（软撤销）分享：保留审计与访问记录，token 立即失效 */
export async function deletePlanShare(
  projectId: number,
  shareId: number
): Promise<{ ok: true } | { ok: false; error: 'not_found'; message: string }> {
  const row = await queryOne<{ id: number; revoked_at: Date | string | null }>(
    `SELECT s.id, s.revoked_at
     FROM plan_shares s
     JOIN project_plans p ON p.id = s.plan_id
     WHERE s.id = $1 AND p.project_id = $2`,
    [shareId, projectId]
  );
  if (!row) {
    return { ok: false, error: 'not_found', message: '分享不存在' };
  }
  if (!row.revoked_at) {
    await queryOne('UPDATE plan_shares SET revoked_at = NOW() WHERE id = $1', [shareId]);
  }
  return { ok: true };
}

/** 公开元信息（不泄露计划数据） */
export async function getPublicShareMeta(token: string): Promise<
  | {
      ok: true;
      data: {
        projectName: string;
        planName: string;
        requiresPassword: boolean;
        expiresAt: string;
        status: 'valid';
      };
    }
  | { ok: false; error: 'invalid' }
> {
  const row = await getShareByToken(token);
  if (!row) return { ok: false, error: 'invalid' };
  const options = normalizeOptions(row.options);
  if (!isShareAccessible(row, options)) return { ok: false, error: 'invalid' };

  return {
    ok: true,
    data: {
      projectName: row.project_name,
      planName: row.plan_name,
      requiresPassword: requiresPassword(row),
      expiresAt: toIso(row.expires_at) as string,
      status: 'valid',
    },
  };
}

/** 票据载荷 */
interface ShareTicketPayload extends jwt.JwtPayload {
  scope: 'plan_share';
  shareId: number;
  planId: number;
}

/** 签发短期分享票据（默认 2 小时，且不超过分享有效期） */
function issueShareTicket(row: PlanShareRow): { ticket: string; expiresAt: string } {
  const shareRemainSeconds = Math.floor(
    (new Date(row.expires_at).getTime() - Date.now()) / 1000
  );
  const ttl = Math.max(1, Math.min(TICKET_TTL_SECONDS, shareRemainSeconds));
  const payload: Omit<ShareTicketPayload, 'iat' | 'exp'> = {
    scope: 'plan_share',
    shareId: row.id,
    planId: row.plan_id,
  };
  const ticket = jwt.sign(payload, TICKET_SECRET, { expiresIn: ttl });
  return { ticket, expiresAt: new Date(Date.now() + ttl * 1000).toISOString() };
}

/** 校验票据是否对应该分享 */
function verifyShareTicket(ticket: string, row: PlanShareRow): boolean {
  try {
    const payload = jwt.verify(ticket, TICKET_SECRET) as ShareTicketPayload;
    return (
      payload.scope === 'plan_share' &&
      payload.shareId === row.id &&
      payload.planId === row.plan_id
    );
  } catch {
    return false;
  }
}

export type UnlockResult =
  | { ok: true; data: { ticket: string; expiresAt: string; requiresPassword: boolean } }
  | { ok: false; error: 'invalid' }
  | { ok: false; error: 'locked'; retryAfterSeconds: number }
  | { ok: false; error: 'wrong_password'; remainingAttempts: number };

/** 解锁：校验密码并签发短期票据；失败计数与锁定 */
export async function unlockPlanShare(token: string, password: string): Promise<UnlockResult> {
  const row = await getShareByToken(token);
  if (!row) return { ok: false, error: 'invalid' };
  const options = normalizeOptions(row.options);
  if (!isShareAccessible(row, options)) return { ok: false, error: 'invalid' };

  // 锁定已到期：重置失败计数
  let lockedUntil = row.locked_until ? new Date(row.locked_until) : null;
  if (lockedUntil && lockedUntil.getTime() > Date.now()) {
    return {
      ok: false,
      error: 'locked',
      retryAfterSeconds: Math.max(1, Math.ceil((lockedUntil.getTime() - Date.now()) / 1000)),
    };
  }
  if (lockedUntil) {
    await queryOne(
      'UPDATE plan_shares SET failed_attempts = 0, locked_until = NULL WHERE id = $1',
      [row.id]
    );
    lockedUntil = null;
  }

  // 无密码分享：直接签发票据，便于前端统一流程
  if (!requiresPassword(row)) {
    const issued = issueShareTicket(row);
    return {
      ok: true,
      data: { ...issued, requiresPassword: false },
    };
  }

  const valid = await bcrypt.compare(password, row.password_hash);
  if (!valid) {
    const state = await queryOne<{ failed_attempts: number; locked_until: Date | string | null }>(
      `UPDATE plan_shares
       SET failed_attempts = failed_attempts + 1,
           locked_until = CASE
             WHEN failed_attempts + 1 >= $2 THEN NOW() + ($3 || ' minutes')::interval
             ELSE locked_until
           END
       WHERE id = $1
       RETURNING failed_attempts, locked_until`,
      [row.id, MAX_FAILED_ATTEMPTS, LOCK_MINUTES]
    );
    const locked = state?.locked_until ? new Date(state.locked_until) : null;
    if (locked && locked.getTime() > Date.now()) {
      return {
        ok: false,
        error: 'locked',
        retryAfterSeconds: Math.max(1, Math.ceil((locked.getTime() - Date.now()) / 1000)),
      };
    }
    const remaining = Math.max(0, MAX_FAILED_ATTEMPTS - (state?.failed_attempts ?? 1));
    return { ok: false, error: 'wrong_password', remainingAttempts: remaining };
  }

  await queryOne(
    'UPDATE plan_shares SET failed_attempts = 0, locked_until = NULL WHERE id = $1',
    [row.id]
  );

  const issued = issueShareTicket(row);
  return { ok: true, data: { ...issued, requiresPassword: true } };
}

/** 公开数据中的脱敏任务 */
export interface PublicPlanTask {
  id: number;
  parentId: number | null;
  wbsCode: string;
  depth: number;
  sortOrder: number;
  name: string;
  taskType: string;
  startDate: string | null;
  endDate: string | null;
  durationDays: number;
  progress: number;
  priority: string;
  notes?: string | null;
  assignees?: { displayName: string; role: string | null }[];
  deliverables?: { id: number; name: string; description: string | null; sortOrder: number }[];
}

export interface PublicPlanData {
  project: { name: string };
  plan: {
    name: string;
    description: string | null;
    startDate: string | null;
    endDate: string | null;
  };
  tasks: PublicPlanTask[];
  dependencies: { id: number; predecessorId: number; successorId: number; depType: string; lagDays: number }[];
  columns: {
    columnKey: string;
    label: string | null;
    visible: boolean;
    width: number;
    sortOrder: number;
    isCustom: boolean;
    config: Record<string, unknown>;
  }[];
  members: { displayName: string }[];
}

/** 按 scope 白名单脱敏任务 */
function sanitizeTasks(
  views: PlanTaskView[],
  scope: PlanShareScope
): PublicPlanTask[] {
  return views.map((task) => {
    const item: PublicPlanTask = {
      id: task.id,
      parentId: task.parentId,
      wbsCode: task.wbsCode,
      depth: task.depth,
      sortOrder: task.sortOrder,
      name: task.name,
      taskType: task.taskType,
      startDate: task.startDate,
      endDate: task.endDate,
      durationDays: task.durationDays,
      progress: task.progress,
      priority: task.priority,
    };
    if (scope.showNotes) item.notes = task.notes;
    if (scope.showAssignees) {
      item.assignees = task.assignees.map((a) => ({
        displayName: a.displayName,
        role: a.role,
      }));
    }
    if (scope.showDeliverables) {
      item.deliverables = task.deliverables.map((d) => ({
        id: d.id,
        name: d.name,
        description: d.description,
        sortOrder: d.sortOrder,
      }));
    }
    return item;
  });
}

export type PublicDataResult =
  | { ok: true; data: PublicPlanData }
  | { ok: false; error: 'invalid' | 'ticket_required' | 'ticket_invalid' };

/**
 * 公开只读数据：票据校验 + 访问计数 + scope 白名单过滤
 */
export async function getPublicPlanData(
  token: string,
  ticket: string | null
): Promise<PublicDataResult> {
  const row = await getShareByToken(token);
  if (!row) return { ok: false, error: 'invalid' };
  const options = normalizeOptions(row.options);
  if (!isShareAccessible(row, options)) return { ok: false, error: 'invalid' };

  if (requiresPassword(row)) {
    if (!ticket) return { ok: false, error: 'ticket_required' };
    if (!verifyShareTicket(ticket, row)) return { ok: false, error: 'ticket_invalid' };
  }

  // 原子递增访问计数；超过 maxViews / 已失效时拒绝
  const counted = await queryOne<{ access_count: number }>(
    `UPDATE plan_shares
     SET access_count = access_count + 1,
         last_accessed_at = NOW()
     WHERE id = $1
       AND revoked_at IS NULL
       AND expires_at > NOW()
       AND COALESCE((options->>'enabled')::boolean, TRUE) = TRUE
       AND (options->>'maxViews' IS NULL OR access_count < (options->>'maxViews')::int)
     RETURNING access_count`,
    [row.id]
  );
  if (!counted) return { ok: false, error: 'invalid' };

  const [taskRows, dependencyRows, assigneeRows, deliverableRows, columnRows, memberRows] =
    await Promise.all([
      queryMany<PlanTaskRow>('SELECT * FROM plan_tasks WHERE plan_id = $1 ORDER BY sort_order, id', [
        row.plan_id,
      ]),
      queryMany<PlanDependencyRow>(
        'SELECT * FROM plan_task_dependencies WHERE plan_id = $1 ORDER BY id',
        [row.plan_id]
      ),
      options.scope.showAssignees
        ? queryMany<PlanAssigneeRow>(
            `SELECT pa.*, u.display_name
             FROM plan_task_assignees pa
             JOIN users u ON u.id = pa.user_id
             WHERE pa.plan_id = $1
             ORDER BY pa.id`,
            [row.plan_id]
          )
        : Promise.resolve([] as PlanAssigneeRow[]),
      options.scope.showDeliverables
        ? queryMany<PlanDeliverableRow>(
            'SELECT * FROM plan_task_deliverables WHERE plan_id = $1 ORDER BY task_id, sort_order, id',
            [row.plan_id]
          )
        : Promise.resolve([] as PlanDeliverableRow[]),
      queryMany<PlanColumnRow>(
        `SELECT * FROM plan_columns
         WHERE plan_id = $1 AND user_id IS NULL
         ORDER BY sort_order, id`,
        [row.plan_id]
      ),
      queryMany<{ display_name: string }>(
        `SELECT DISTINCT u.display_name
         FROM project_members pm
         JOIN users u ON u.id = pm.user_id
         WHERE pm.project_id = $1
         ORDER BY u.display_name`,
        [row.project_id]
      ),
    ]);

  const taskViews = buildTaskTree(taskRows, assigneeRows, deliverableRows, []);

  return {
    ok: true,
    data: {
      project: { name: row.project_name },
      plan: {
        name: row.plan_name,
        description: row.plan_description,
        startDate: toDateStr(row.plan_start_date),
        endDate: toDateStr(row.plan_end_date),
      },
      tasks: sanitizeTasks(taskViews, options.scope),
      dependencies: options.scope.showDependencies
        ? dependencyRows.map((d) => ({
            id: d.id,
            predecessorId: d.predecessor_id,
            successorId: d.successor_id,
            depType: d.dep_type,
            lagDays: Number(d.lag_days),
          }))
        : [],
      columns: columnRows.map((c) => ({
        columnKey: c.column_key,
        label: c.label,
        visible: c.visible,
        width: c.width,
        sortOrder: c.sort_order,
        isCustom: c.is_custom,
        config: c.config || {},
      })),
      members: memberRows.map((m) => ({ displayName: m.display_name })),
    },
  };
}
