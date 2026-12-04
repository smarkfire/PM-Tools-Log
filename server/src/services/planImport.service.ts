/**
 * 项目计划 Excel 导入：解析、校验、预览与事务写入
 *
 * 规则（对齐方案 3.10 / 7.5 / D8）：
 * - 仅支持 .xlsx；层级优先用「层级」列，缺失时按 WBS 前缀或名称缩进推导；
 * - WBS 仅用于校验与前置任务引用，落库后由系统按树结构重新生成（D4）；
 * - 前置任务格式：WBS+类型+延隔（如 1.2FS+2），导入后映射为真实 task_id；
 * - 资源按 username 优先、display_name 兜底匹配项目成员，重名报错；
 * - 预览阶段列出全部错误，不写库；确认阶段任一错误则整体拒绝、事务回滚；
 * - 导入模式：追加（默认）/ 覆盖（需 confirm=true 二次确认）；合并一期不做。
 */
import crypto from 'crypto';
import ExcelJS from 'exceljs';
import { queryMany, queryOne, withTransaction } from '../config/db';
import { PlanDependencyRow, PlanRow } from '../types';
import { getOrCreatePlan, recalcAndPersistTree } from './plan.service';
import { countWorkdays, schedulePlan } from './planSchedule.service';
import {
  PLAN_IMPORT_MAX_ASSIGNEES,
  PLAN_IMPORT_MAX_DELIVERABLES,
  PLAN_IMPORT_MAX_DELIVERABLE_LENGTH,
  PLAN_IMPORT_MAX_DEPTH,
  PLAN_IMPORT_MAX_NAME_LENGTH,
  PLAN_IMPORT_MAX_NOTES_LENGTH,
  PLAN_IMPORT_MAX_PREDECESSORS,
  PLAN_IMPORT_MAX_ROWS,
  parsePlanPriorityLabel,
  parsePlanTaskTypeLabel,
} from './planExcel.service';

export type PlanImportMode = 'append' | 'overwrite';

export interface PlanImportErrorItem {
  row: number;
  field: string;
  message: string;
}

export interface PlanImportMember {
  userId: number;
  username: string;
  displayName: string;
}

export interface ParsedImportAssignee {
  userId: number;
  username: string;
  displayName: string;
  allocationPct: number;
}

export interface ParsedImportDeliverable {
  name: string;
}

export interface ParsedImportDependency {
  predecessorTempId: string;
  wbsCode: string;
  depType: 'FS' | 'SS' | 'FF' | 'SF';
  lagDays: number;
}

export interface ParsedImportTask {
  tempId: string;
  parentTempId: string | null;
  row: number;
  level: number;
  wbsCode: string;
  name: string;
  taskType: 'task' | 'summary' | 'milestone';
  typeExplicit: boolean;
  startDate: string | null;
  endDate: string | null;
  durationDays: number;
  progress: number;
  priority: string;
  notes: string | null;
  assignees: ParsedImportAssignee[];
  deliverables: ParsedImportDeliverable[];
  dependencies: ParsedImportDependency[];
}

export interface ImportPreviewSummary {
  total: number;
  valid: number;
  errors: number;
  maxDepth: number;
  rowsRead: number;
  blankRows: number;
}

export interface ImportPreview {
  plan: {
    id: number;
    name: string;
    version: number;
    startDate: string | null;
    endDate: string | null;
  };
  summary: ImportPreviewSummary;
  errors: PlanImportErrorItem[];
  tasks: ParsedImportTask[];
  mode: PlanImportMode;
  diff: {
    existingTasks: number;
    willCreate: number;
    willDelete: number;
  };
  previewToken: string;
  expiresAt: string;
}

export type ApplyPlanImportResult =
  | {
      status: 'ok';
      version: number;
      mode: PlanImportMode;
      created: number;
      deleted: number;
      dependencies: number;
      assignees: number;
      deliverables: number;
      maxDepth: number;
    }
  | { status: 'conflict'; version: number }
  | { status: 'not_found' }
  | { status: 'invalid'; message: string; errors?: PlanImportErrorItem[] };

/** 导入业务错误（控制器转换为 400/413） */
export class PlanImportError extends Error {
  status: number;
  errors?: PlanImportErrorItem[];

  constructor(message: string, status = 400, errors?: PlanImportErrorItem[]) {
    super(message);
    this.name = 'PlanImportError';
    this.status = status;
    this.errors = errors;
  }
}

// ==================== 列识别 ====================

const HEADER_ALIASES: Record<string, string[]> = {
  wbs: ['wbs', 'wbs编号', 'wbs编码', '编号'],
  level: ['层级', '级别', 'level'],
  name: ['任务名称', '任务', '名称'],
  taskType: ['类型', '任务类型'],
  startDate: ['开始日期', '开始时间', '开始'],
  endDate: ['结束日期', '结束时间', '结束'],
  duration: ['工期', '天数', '工时'],
  progress: ['进度', '完成进度', '完成率'],
  priority: ['优先级', 'priority'],
  predecessors: ['前置任务', '前置', '依赖', '前置依赖'],
  assignees: ['资源', '负责人', '资源分配', '执行人'],
  notes: ['备注', '说明'],
  deliverables: ['交付物', '里程碑交付物', '成果物'],
};

function normalizeHeader(value: unknown): string {
  return String(value ?? '')
    .replace(/[\s\u3000]/g, '')
    .replace(/[（(][^）)]*[）)]/g, '')
    .toLowerCase();
}

const HEADER_KEY_BY_ALIAS = new Map<string, string>();
for (const [key, aliases] of Object.entries(HEADER_ALIASES)) {
  for (const alias of aliases) HEADER_KEY_BY_ALIAS.set(normalizeHeader(alias), key);
}

/** 单元格取值：公式只取缓存值（result），不执行公式 */
function unwrapCellValue(value: any): any {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value;
  if (typeof value === 'object') {
    if (Array.isArray(value.richText)) {
      return value.richText.map((item: any) => item?.text ?? '').join('');
    }
    if ('result' in value) return unwrapCellValue(value.result);
    if (typeof value.text === 'string') return value.text;
    if ('error' in value) return null;
    return null;
  }
  return value;
}

function cellText(cell: ExcelJS.Cell | undefined): string {
  if (!cell) return '';
  const value = unwrapCellValue(cell.value);
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return formatUtcDate(value);
  if (typeof value === 'number') return String(value);
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  return String(value);
}

function formatUtcDate(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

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

/** 日期解析：支持 Date、Excel 序列号、YYYY-MM-DD / YYYY/MM/DD / YYYY.MM.DD */
function parseDateCell(value: any): { date: string | null; invalid: boolean } {
  if (value === null || value === undefined || value === '') return { date: null, invalid: false };
  if (value instanceof Date) return { date: formatUtcDate(value), invalid: false };
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 1) return { date: null, invalid: true };
    const ms = Math.round((value - 25569) * 86400 * 1000);
    return { date: formatUtcDate(new Date(ms)), invalid: false };
  }
  const text = String(value).trim();
  if (!text) return { date: null, invalid: false };
  const matched = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T].*)?$/.exec(text);
  if (!matched) return { date: null, invalid: true };
  const year = Number(matched[1]);
  const month = Number(matched[2]);
  const day = Number(matched[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return { date: null, invalid: true };
  }
  return { date: formatUtcDate(date), invalid: false };
}

/** 数值解析：空返回 null；非法返回 NaN；支持 "50%" / "1,200" */
function parseNumberCell(value: any): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
  if (value instanceof Date || typeof value === 'boolean') return NaN;
  const text = String(value).replace(/[,，\s%]/g, '');
  if (!text) return null;
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : NaN;
}

/** 名称缩进推导层级（导出使用 Excel 缩进，此处兜底兼容手工空格缩进） */
function levelFromIndent(text: string): number {
  const matched = /^[\s\u3000]*/.exec(text);
  const spaces = (matched ? matched[0] : '').replace(/\t/g, '  ').length;
  return Math.min(PLAN_IMPORT_MAX_DEPTH, Math.floor(spaces / 2) + 1);
}

interface ResolvedColumnMap {
  headerRow: number;
  columns: Map<string, number>;
}

/** 在前 10 行中定位表头（必须包含任务名称列） */
function locateHeader(sheet: ExcelJS.Worksheet): ResolvedColumnMap {
  let best: ResolvedColumnMap | null = null;
  const maxScan = Math.min(sheet.rowCount || 0, 10);
  for (let rowNumber = 1; rowNumber <= maxScan; rowNumber += 1) {
    const row = sheet.getRow(rowNumber);
    const columns = new Map<string, number>();
    const lastColumn = Math.max(row.cellCount || 0, (sheet.columnCount || 0));
    for (let col = 1; col <= lastColumn; col += 1) {
      const key = HEADER_KEY_BY_ALIAS.get(normalizeHeader(cellText(row.getCell(col))));
      if (key && !columns.has(key)) columns.set(key, col);
    }
    if (columns.has('name') && (!best || columns.size > best.columns.size)) {
      best = { headerRow: rowNumber, columns };
    }
  }
  if (!best) {
    throw new PlanImportError('模板缺少「任务名称」列，请使用标准导入模板');
  }
  return best;
}

/** 读取项目成员 */
export async function loadPlanImportMembers(projectId: number): Promise<PlanImportMember[]> {
  const rows = await queryMany<{ user_id: number; username: string; display_name: string }>(
    `SELECT pm.user_id, u.username, u.display_name
     FROM project_members pm
     JOIN users u ON u.id = pm.user_id
     WHERE pm.project_id = $1
     ORDER BY u.display_name`,
    [projectId]
  );
  return rows.map((row) => ({
    userId: row.user_id,
    username: row.username,
    displayName: row.display_name,
  }));
}

// ==================== 解析 ====================

interface ParseOutcome {
  tasks: ParsedImportTask[];
  errors: PlanImportErrorItem[];
  summary: ImportPreviewSummary;
}

/** 解析工作簿（纯读，不写库） */
export async function parsePlanImportBuffer(
  buffer: Buffer,
  members: PlanImportMember[],
  calendar: Record<string, any>
): Promise<ParseOutcome> {
  if (!buffer || buffer.length === 0) {
    throw new PlanImportError('上传文件为空');
  }
  // xlsx 为 zip 格式，先做快速魔数校验
  if (buffer.length < 4 || buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
    throw new PlanImportError('文件不是有效的 .xlsx 文件');
  }

  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer as any);
  } catch {
    throw new PlanImportError('无法解析 Excel 文件，请确认文件为有效的 .xlsx');
  }
  const sheet = workbook.worksheets[0];
  if (!sheet) throw new PlanImportError('Excel 文件中没有工作表');

  const { headerRow, columns } = locateHeader(sheet);
  const errors: PlanImportErrorItem[] = [];
  const tasks: ParsedImportTask[] = [];
  const erroredRows = new Set<number>();
  const wbsOwner = new Map<string, number>();

  // 成员索引：username 优先，displayName 兜底（重名报错）
  const memberByUsername = new Map<string, PlanImportMember>();
  const membersByDisplayName = new Map<string, PlanImportMember[]>();
  for (const member of members) {
    memberByUsername.set(member.username.toLowerCase(), member);
    const list = membersByDisplayName.get(member.displayName);
    if (list) list.push(member);
    else membersByDisplayName.set(member.displayName, [member]);
  }

  const getValue = (row: ExcelJS.Row, key: string): any => {
    const col = columns.get(key);
    if (!col) return null;
    return unwrapCellValue(row.getCell(col).value);
  };
  const getText = (row: ExcelJS.Row, key: string): string => {
    const col = columns.get(key);
    return col ? cellText(row.getCell(col)) : '';
  };

  let rowsRead = 0;
  let blankRows = 0;
  let dataRows = 0;
  let lastLevel = 0;
  const stack: string[] = [];
  const stackWbs: string[] = [];
  const wbsCounters: number[] = [];

  const addError = (row: number, field: string, message: string): void => {
    errors.push({ row, field, message });
    erroredRows.add(row);
  };

  const maxScanRow = sheet.rowCount || 0;
  for (let rowNumber = headerRow + 1; rowNumber <= maxScanRow; rowNumber += 1) {
    const row = sheet.getRow(rowNumber);
    rowsRead += 1;

    let hasContent = false;
    for (const key of Object.keys(HEADER_ALIASES)) {
      if (getText(row, key).trim() !== '') {
        hasContent = true;
        break;
      }
    }
    if (!hasContent) {
      blankRows += 1;
      continue;
    }
    dataRows += 1;
    if (dataRows > PLAN_IMPORT_MAX_ROWS) {
      addError(
        rowNumber,
        'row',
        `数据行超过 ${PLAN_IMPORT_MAX_ROWS} 行上限，已停止解析`
      );
      break;
    }

    const rowErrorsBefore = errors.length;
    const rawName = getText(row, 'name');
    const name = rawName.replace(/^[\s\u3000]+/, '').trim();
    if (!name) {
      addError(rowNumber, 'name', '任务名称不能为空');
    } else if (name.length > PLAN_IMPORT_MAX_NAME_LENGTH) {
      addError(rowNumber, 'name', `任务名称不能超过 ${PLAN_IMPORT_MAX_NAME_LENGTH} 个字符`);
    }

    // 层级：层级列 > WBS 段数 > 名称缩进
    const rawWbs = getText(row, 'wbs').trim();
    let wbsProvided: string | null = null;
    let wbsDepth: number | null = null;
    if (rawWbs) {
      if (rawWbs.length > 64) {
        addError(rowNumber, 'wbs', 'WBS 长度不能超过 64 个字符');
      } else if (/^\d+(\.\d+)*$/.test(rawWbs)) {
        wbsProvided = rawWbs;
        wbsDepth = rawWbs.split('.').length;
      } else {
        addError(rowNumber, 'wbs', 'WBS 格式应为 1 / 1.2 / 1.2.3');
      }
    }

    const rawLevel = getText(row, 'level').trim();
    let parsedLevel: number | null = null;
    if (rawLevel) {
      const value = Number(rawLevel);
      if (Number.isInteger(value) && value >= 1) parsedLevel = value;
      else addError(rowNumber, 'level', '层级应为大于 0 的整数');
    }
    if (parsedLevel !== null && wbsDepth !== null && parsedLevel !== wbsDepth) {
      addError(rowNumber, 'wbs', 'WBS 段数与「层级」不一致');
    }

    let level =
      parsedLevel !== null
        ? parsedLevel
        : wbsDepth !== null
          ? wbsDepth
          : rawLevel || rawWbs
            ? 1
            : levelFromIndent(rawName);
    if (level > lastLevel + 1) {
      addError(
        rowNumber,
        'level',
        `层级跳跃：当前为 ${level} 级，上一行为 ${lastLevel || 0} 级`
      );
      level = lastLevel + 1;
    }
    if (level < 1) level = 1;
    if (level > PLAN_IMPORT_MAX_DEPTH) {
      addError(rowNumber, 'level', `层级不能超过 ${PLAN_IMPORT_MAX_DEPTH} 层`);
      level = PLAN_IMPORT_MAX_DEPTH;
    }

    // 生成树结构下的规范 WBS（用于没有填写 WBS 时的依赖引用）
    while (wbsCounters.length < level) wbsCounters.push(0);
    wbsCounters[level - 1] += 1;
    wbsCounters.length = level;
    const generatedWbs = wbsCounters.join('.');
    const wbsCode = wbsProvided || generatedWbs;
    if (wbsOwner.has(wbsCode)) {
      addError(rowNumber, 'wbs', `WBS 重复：${wbsCode}（与第 ${wbsOwner.get(wbsCode)} 行重复）`);
    } else {
      wbsOwner.set(wbsCode, rowNumber);
    }

    const parentTempId = level > 1 ? stack[level - 2] || null : null;
    const parentWbs = level > 1 ? stackWbs[level - 2] || null : null;
    if (level > 1 && parentTempId === null) {
      addError(rowNumber, 'level', '找不到上级任务，请检查层级');
    }

    // 类型
    const rawType = getText(row, 'taskType').trim();
    let taskType: 'task' | 'summary' | 'milestone' = 'task';
    let typeExplicit = false;
    if (rawType) {
      const parsed = parsePlanTaskTypeLabel(rawType);
      if (parsed) {
        taskType = parsed;
        typeExplicit = true;
      } else {
        addError(rowNumber, 'taskType', '类型应为 任务 / 摘要 / 里程碑');
      }
    }

    // 日期
    const start = parseDateCell(getValue(row, 'startDate'));
    if (start.invalid) addError(rowNumber, 'startDate', '日期格式应为 YYYY-MM-DD');
    const end = parseDateCell(getValue(row, 'endDate'));
    if (end.invalid) addError(rowNumber, 'endDate', '日期格式应为 YYYY-MM-DD');
    if (start.date && end.date && end.date < start.date) {
      addError(rowNumber, 'endDate', '结束日期不能早于开始日期');
    }

    // 工期
    const durationRaw = parseNumberCell(getValue(row, 'duration'));
    let durationDays: number;
    if (taskType === 'milestone') {
      durationDays = 0;
    } else if (durationRaw === null) {
      durationDays =
        start.date && end.date ? countWorkdays(start.date, end.date, calendar) : 1;
    } else if (Number.isNaN(durationRaw)) {
      addError(rowNumber, 'duration', '工期应为非负数值');
      durationDays = start.date && end.date ? countWorkdays(start.date, end.date, calendar) : 1;
    } else if (durationRaw < 0) {
      addError(rowNumber, 'duration', '工期不能为负数');
      durationDays = 0;
    } else if (durationRaw > 100000) {
      addError(rowNumber, 'duration', '工期超出合理范围');
      durationDays = 0;
    } else {
      durationDays = Math.round(durationRaw);
    }

    // 进度
    const progressRaw = parseNumberCell(getValue(row, 'progress'));
    let progress = 0;
    if (progressRaw === null) {
      progress = 0;
    } else if (Number.isNaN(progressRaw) || progressRaw < 0 || progressRaw > 100) {
      addError(rowNumber, 'progress', '进度应为 0-100 的数值');
      progress = 0;
    } else {
      progress = Math.round(progressRaw);
    }

    // 优先级
    const rawPriority = getText(row, 'priority').trim();
    let priority = 'none';
    if (rawPriority) {
      const parsed = parsePlanPriorityLabel(rawPriority);
      if (parsed) priority = parsed;
      else addError(rowNumber, 'priority', '优先级应为 最高 / 高 / 普通 / 低 / 最低 / 无');
    }

    // 备注
    const rawNotes = getText(row, 'notes').trim();
    let notes: string | null = rawNotes || null;
    if (notes && notes.length > PLAN_IMPORT_MAX_NOTES_LENGTH) {
      addError(rowNumber, 'notes', `备注不能超过 ${PLAN_IMPORT_MAX_NOTES_LENGTH} 个字符`);
      notes = notes.slice(0, PLAN_IMPORT_MAX_NOTES_LENGTH);
    }

    // 资源
    const assignees: ParsedImportAssignee[] = [];
    const assigneeSeen = new Set<number>();
    const rawAssignees = getText(row, 'assignees').trim();
    if (rawAssignees) {
      const tokens = rawAssignees.split(/[;；,，\n]+/).map((item) => item.trim()).filter(Boolean);
      if (tokens.length > PLAN_IMPORT_MAX_ASSIGNEES) {
        addError(rowNumber, 'assignees', `单个任务资源不能超过 ${PLAN_IMPORT_MAX_ASSIGNEES} 个`);
      }
      for (const token of tokens.slice(0, PLAN_IMPORT_MAX_ASSIGNEES)) {
        const matched = /^(.*?)[（(]\s*(\d+(?:\.\d+)?)\s*%\s*[）)]$/.exec(token);
        const memberName = (matched ? matched[1] : token).trim();
        const pct = matched ? Number(matched[2]) : 100;
        if (!memberName) continue;
        if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
          addError(rowNumber, 'assignees', `资源比例应为 0-100：${token}`);
          continue;
        }
        const resolved = resolveMember(memberName, memberByUsername, membersByDisplayName);
        if (resolved.ambiguous) {
          addError(rowNumber, 'assignees', `资源重名，请使用唯一用户名：${memberName}`);
          continue;
        }
        if (!resolved.member) {
          addError(rowNumber, 'assignees', `资源不是项目成员：${memberName}`);
          continue;
        }
        const member = resolved.member;
        if (assigneeSeen.has(member.userId)) continue;
        assigneeSeen.add(member.userId);
        assignees.push({
          userId: member.userId,
          username: member.username,
          displayName: member.displayName,
          allocationPct: pct,
        });
      }
    }

    // 交付物
    const deliverables: ParsedImportDeliverable[] = [];
    const rawDeliverables = getText(row, 'deliverables').trim();
    if (rawDeliverables) {
      const tokens = rawDeliverables
        .split(/[;；\n]+/)
        .map((item) => item.trim())
        .filter(Boolean);
      if (tokens.length > PLAN_IMPORT_MAX_DELIVERABLES) {
        addError(rowNumber, 'deliverables', `单个任务交付物不能超过 ${PLAN_IMPORT_MAX_DELIVERABLES} 个`);
      }
      for (const token of tokens.slice(0, PLAN_IMPORT_MAX_DELIVERABLES)) {
        if (token.length > PLAN_IMPORT_MAX_DELIVERABLE_LENGTH) {
          addError(
            rowNumber,
            'deliverables',
            `交付物名称不能超过 ${PLAN_IMPORT_MAX_DELIVERABLE_LENGTH} 个字符`
          );
          continue;
        }
        deliverables.push({ name: token });
      }
    }

    // 前置任务（先记录引用，全部行解析完再解析 WBS → tempId）
    const predecessorRefs: Array<{ wbsCode: string; depType: 'FS' | 'SS' | 'FF' | 'SF'; lagDays: number }> =
      [];
    const rawPredecessors = getText(row, 'predecessors').trim();
    if (rawPredecessors) {
      const tokens = rawPredecessors
        .split(/[;；,，\n]+/)
        .map((item) => item.trim())
        .filter(Boolean);
      if (tokens.length > PLAN_IMPORT_MAX_PREDECESSORS) {
        addError(rowNumber, 'predecessors', `前置任务不能超过 ${PLAN_IMPORT_MAX_PREDECESSORS} 个`);
      }
      for (const token of tokens.slice(0, PLAN_IMPORT_MAX_PREDECESSORS)) {
        const matched = /^(\d+(?:\.\d+)*)\s*(FS|SS|FF|SF)?\s*([+-]\d+)?$/i.exec(token);
        if (!matched) {
          addError(rowNumber, 'predecessors', `前置任务格式应为 WBS+类型+延隔：${token}`);
          continue;
        }
        const lag = matched[3] ? Number(matched[3]) : 0;
        if (!Number.isFinite(lag) || Math.abs(lag) > 100000) {
          addError(rowNumber, 'predecessors', `前置任务延隔超出合理范围：${token}`);
          continue;
        }
        predecessorRefs.push({
          wbsCode: matched[1],
          depType: (matched[2] ? matched[2].toUpperCase() : 'FS') as 'FS' | 'SS' | 'FF' | 'SF',
          lagDays: Math.trunc(lag),
        });
      }
    }

    const tempId = `t${rowNumber}`;
    const task: ParsedImportTask = {
      tempId,
      parentTempId,
      row: rowNumber,
      level,
      wbsCode,
      name: name || `第 ${rowNumber} 行任务`,
      taskType,
      typeExplicit,
      startDate: start.date,
      endDate: end.date,
      durationDays,
      progress,
      priority,
      notes,
      assignees,
      deliverables,
      dependencies: [],
    };
    // 前置引用暂存在内部字段（JSON 中不输出）
    (task as ParsedImportTask & { _predecessorRefs?: typeof predecessorRefs })._predecessorRefs =
      predecessorRefs;

    tasks.push(task);

    stack[level - 1] = tempId;
    stack.length = level;
    stackWbs[level - 1] = wbsCode;
    stackWbs.length = level;
    lastLevel = level;

    if (errors.length === rowErrorsBefore && parentWbs && wbsProvided) {
      // 有父级且显式填写 WBS 时校验前缀（WBS 仅做提示性校验，不阻断其他字段）
      if (!wbsProvided.startsWith(`${parentWbs}.`)) {
        addError(rowNumber, 'wbs', `WBS 应以父级 WBS「${parentWbs}.」开头`);
      }
    }
  }

  // 树结构后处理：有子任务但类型留空 → 摘要
  const hasChildren = new Set<string>();
  for (const task of tasks) {
    if (task.parentTempId) hasChildren.add(task.parentTempId);
  }
  for (const task of tasks) {
    if (!task.typeExplicit && hasChildren.has(task.tempId)) task.taskType = 'summary';
  }

  // 解析前置任务 WBS → tempId
  const tempIdByWbs = new Map<string, string>();
  for (const task of tasks) {
    if (!tempIdByWbs.has(task.wbsCode)) tempIdByWbs.set(task.wbsCode, task.tempId);
  }
  for (const task of tasks) {
    const refs =
      (task as ParsedImportTask & {
        _predecessorRefs?: Array<{ wbsCode: string; depType: 'FS' | 'SS' | 'FF' | 'SF'; lagDays: number }>;
      })._predecessorRefs || [];
    const seen = new Set<string>();
    for (const ref of refs) {
      const predecessorTempId = tempIdByWbs.get(ref.wbsCode);
      if (!predecessorTempId) {
        addError(task.row, 'predecessors', `前置任务不存在：${ref.wbsCode}`);
        continue;
      }
      if (predecessorTempId === task.tempId) {
        addError(task.row, 'predecessors', '前置任务不能是任务自身');
        continue;
      }
      if (seen.has(predecessorTempId)) continue;
      seen.add(predecessorTempId);
      task.dependencies.push({
        predecessorTempId,
        wbsCode: ref.wbsCode,
        depType: ref.depType,
        lagDays: ref.lagDays,
      });
    }
    delete (task as ParsedImportTask & { _predecessorRefs?: unknown })._predecessorRefs;
  }

  // 依赖成环检测（Kahn）
  const cycleRow = detectDependencyCycle(tasks);
  if (cycleRow !== null) {
    addError(cycleRow, 'predecessors', '依赖关系存在环，请调整前置任务');
  }

  if (tasks.length === 0) {
    addError(headerRow + 1, 'row', '未解析到有效任务，请检查模板内容');
  }

  const maxDepth = tasks.reduce((max, task) => Math.max(max, task.level), 0);
  return {
    tasks,
    errors,
    summary: {
      total: tasks.length,
      valid: tasks.filter((task) => !erroredRows.has(task.row)).length,
      errors: errors.length,
      maxDepth,
      rowsRead,
      blankRows,
    },
  };
}

function resolveMember(
  name: string,
  byUsername: Map<string, PlanImportMember>,
  byDisplayName: Map<string, PlanImportMember[]>
): { member: PlanImportMember | null; ambiguous: boolean } {
  const byUser = byUsername.get(name.toLowerCase());
  if (byUser) return { member: byUser, ambiguous: false };
  const list = byDisplayName.get(name) || [];
  if (list.length === 1) return { member: list[0], ambiguous: false };
  return { member: null, ambiguous: list.length > 1 };
}

function detectDependencyCycle(tasks: ParsedImportTask[]): number | null {
  const indegree = new Map<string, number>();
  const adjacency = new Map<string, string[]>();
  const rowByTemp = new Map<string, number>();
  for (const task of tasks) {
    indegree.set(task.tempId, 0);
    adjacency.set(task.tempId, []);
    rowByTemp.set(task.tempId, task.row);
  }
  for (const task of tasks) {
    for (const dep of task.dependencies) {
      if (!indegree.has(dep.predecessorTempId)) continue;
      adjacency.get(dep.predecessorTempId)!.push(task.tempId);
      indegree.set(task.tempId, (indegree.get(task.tempId) || 0) + 1);
    }
  }
  const queue = [...indegree.keys()].filter((id) => (indegree.get(id) || 0) === 0);
  const visited = new Set<string>();
  while (queue.length > 0) {
    const id = queue.shift() as string;
    visited.add(id);
    for (const next of adjacency.get(id) || []) {
      const value = (indegree.get(next) || 0) - 1;
      indegree.set(next, value);
      if (value === 0) queue.push(next);
    }
  }
  for (const id of indegree.keys()) {
    if (!visited.has(id)) return rowByTemp.get(id) ?? null;
  }
  return null;
}

// ==================== 预览缓存 ====================

interface PreviewCacheEntry {
  userId: number;
  projectId: number;
  planId: number;
  planVersion: number;
  tasks: ParsedImportTask[];
  mode: PlanImportMode;
  errorCount: number;
  expiresAt: number;
}

const PREVIEW_TTL_MS = 15 * 60 * 1000;
const PREVIEW_CACHE_LIMIT = 10;
const previewCache = new Map<string, PreviewCacheEntry>();

function sweepPreviewCache(now = Date.now()): void {
  for (const [token, entry] of previewCache) {
    if (entry.expiresAt <= now) previewCache.delete(token);
  }
}

function storePreview(entry: Omit<PreviewCacheEntry, 'expiresAt'>): {
  token: string;
  expiresAt: number;
} {
  const now = Date.now();
  sweepPreviewCache(now);
  while (previewCache.size >= PREVIEW_CACHE_LIMIT) {
    const oldest = previewCache.keys().next().value as string | undefined;
    if (!oldest) break;
    previewCache.delete(oldest);
  }
  const token = crypto.randomBytes(24).toString('base64url');
  const expiresAt = now + PREVIEW_TTL_MS;
  previewCache.set(token, { ...entry, expiresAt });
  return { token, expiresAt };
}

/** 规范化导入模式（缺省追加） */
export function normalizeImportMode(value: unknown): PlanImportMode | null {
  if (value === undefined || value === null || value === '') return 'append';
  return value === 'append' || value === 'overwrite' ? value : null;
}

async function countExistingTasks(planId: number): Promise<number> {
  const row = await queryOne<{ count: string }>(
    'SELECT COUNT(*)::text AS count FROM plan_tasks WHERE plan_id = $1',
    [planId]
  );
  return row ? Number(row.count) : 0;
}

/** 预览导入：解析 + 校验，不写库；返回预览 token 供确认阶段使用 */
export async function previewPlanImport(
  projectId: number,
  userId: number,
  buffer: Buffer,
  modeInput?: unknown
): Promise<ImportPreview> {
  const mode = normalizeImportMode(modeInput);
  if (!mode) throw new PlanImportError('mode 仅支持 append 或 overwrite');

  const plan = await getOrCreatePlan(projectId, userId);
  if (!plan) throw new PlanImportError('项目不存在', 404);

  const members = await loadPlanImportMembers(projectId);
  const outcome = await parsePlanImportBuffer(buffer, members, plan.calendar || {});
  const existingTasks = await countExistingTasks(plan.id);
  const { token, expiresAt } = storePreview({
    userId,
    projectId,
    planId: plan.id,
    planVersion: plan.version,
    tasks: outcome.tasks,
    mode,
    errorCount: outcome.errors.length,
  });

  return {
    plan: {
      id: plan.id,
      name: plan.name,
      version: plan.version,
      startDate: toDateStr(plan.start_date),
      endDate: toDateStr(plan.end_date),
    },
    summary: outcome.summary,
    errors: outcome.errors,
    tasks: outcome.tasks,
    mode,
    diff: {
      existingTasks,
      willCreate: outcome.tasks.length,
      willDelete: mode === 'overwrite' ? existingTasks : 0,
    },
    previewToken: token,
    expiresAt: new Date(expiresAt).toISOString(),
  };
}

// ==================== 确认写入 ====================

export interface ApplyPlanImportInput {
  baseVersion: number;
  mode?: unknown;
  confirm?: boolean;
  previewToken?: string;
  buffer?: Buffer;
}

async function loadPlanRowForApply(projectId: number, userId: number): Promise<PlanRow | null> {
  return getOrCreatePlan(projectId, userId);
}

/** 事务写入导入任务（追加 / 覆盖），重算 WBS 与排期 */
export async function applyPlanImport(
  projectId: number,
  userId: number,
  input: ApplyPlanImportInput
): Promise<ApplyPlanImportResult> {
  const plan = await loadPlanRowForApply(projectId, userId);
  if (!plan) return { status: 'not_found' };

  let tasks: ParsedImportTask[];
  let mode: PlanImportMode | null = normalizeImportMode(input.mode);
  if (!mode) return { status: 'invalid', message: 'mode 仅支持 append 或 overwrite' };

  // 优先使用本次重新上传的文件（预览缓存可能因重启/多实例失效），
  // 仅在未上传文件时回退到 previewToken。
  if (input.buffer) {
    const members = await loadPlanImportMembers(projectId);
    const outcome = await parsePlanImportBuffer(input.buffer, members, plan.calendar || {});
    if (outcome.errors.length > 0) {
      return {
        status: 'invalid',
        message: '导入数据存在校验错误，已取消写入',
        errors: outcome.errors,
      };
    }
    tasks = outcome.tasks;
  } else if (input.previewToken) {
    sweepPreviewCache();
    const entry = previewCache.get(input.previewToken);
    if (!entry) {
      return { status: 'invalid', message: '预览已过期或不存在，请重新上传并预览' };
    }
    if (entry.userId !== userId || entry.projectId !== projectId) {
      return { status: 'invalid', message: '预览 token 与当前用户或项目不匹配' };
    }
    if (entry.expiresAt <= Date.now()) {
      previewCache.delete(input.previewToken);
      return { status: 'invalid', message: '预览已过期，请重新上传并预览' };
    }
    if (entry.errorCount > 0) {
      return { status: 'invalid', message: '预览存在校验错误，请修正后重新导入' };
    }
    tasks = entry.tasks;
    if (input.mode === undefined || input.mode === null || input.mode === '') {
      mode = entry.mode;
    }
  } else {
    return { status: 'invalid', message: '缺少 previewToken 或上传文件' };
  }

  if (mode === 'overwrite' && input.confirm !== true) {
    return { status: 'invalid', message: '覆盖导入需二次确认（confirm=true）' };
  }
  if (tasks.length === 0) {
    return { status: 'invalid', message: '没有可导入的任务' };
  }
  const finalMode: PlanImportMode = mode;

  return withTransaction(async (client) => {
    const lockedRes = await client.query<PlanRow>(
      'SELECT * FROM project_plans WHERE project_id = $1 FOR UPDATE',
      [projectId]
    );
    const locked = lockedRes.rows[0];
    if (!locked) return { status: 'not_found' } as ApplyPlanImportResult;
    if (locked.version !== input.baseVersion) {
      return { status: 'conflict', version: locked.version } as ApplyPlanImportResult;
    }

    let deleted = 0;
    let rootOffset = 0;
    if (finalMode === 'overwrite') {
      const deletedRes = await client.query('DELETE FROM plan_tasks WHERE plan_id = $1', [locked.id]);
      deleted = deletedRes.rowCount ?? 0;
    } else {
      const maxRes = await client.query<{ max: string | null }>(
        `SELECT MAX(sort_order) AS max FROM plan_tasks
         WHERE plan_id = $1 AND parent_id IS NULL`,
        [locked.id]
      );
      rootOffset = Number(maxRes.rows[0]?.max) || 0;
    }

    const idByTemp = new Map<string, number>();
    const siblingCounters = new Map<string, number>();
    let assigneeCount = 0;
    let deliverableCount = 0;

    for (const task of tasks) {
      const parentKey = task.parentTempId || '__root__';
      const nextIndex = (siblingCounters.get(parentKey) || 0) + 1;
      siblingCounters.set(parentKey, nextIndex);
      const isRoot = !task.parentTempId;
      const sortOrder = nextIndex * 1000 + (isRoot ? rootOffset : 0);
      const parentId = task.parentTempId ? idByTemp.get(task.parentTempId) ?? null : null;

      const inserted = await client.query<{ id: number }>(
        `INSERT INTO plan_tasks
           (plan_id, project_id, parent_id, wbs_code, depth, sort_order, name, task_type,
            start_date, end_date, duration_days, progress, priority, schedule_mode, notes, created_by)
         VALUES ($1, $2, $3, NULL, $4, $5, $6, $7, $8::date, $9::date, $10, $11, $12, 'auto', $13, $14)
         RETURNING id`,
        [
          locked.id,
          projectId,
          parentId,
          task.level - 1,
          sortOrder,
          task.name,
          task.taskType,
          task.startDate,
          task.endDate,
          task.taskType === 'milestone' ? 0 : task.durationDays,
          task.progress,
          task.priority,
          task.notes,
          userId,
        ]
      );
      const newId = inserted.rows[0].id;
      idByTemp.set(task.tempId, newId);

      for (const assignee of task.assignees) {
        await client.query(
          `INSERT INTO plan_task_assignees (plan_id, task_id, user_id, allocation_pct)
           VALUES ($1, $2, $3, $4)`,
          [locked.id, newId, assignee.userId, assignee.allocationPct]
        );
        assigneeCount += 1;
      }
      for (let index = 0; index < task.deliverables.length; index += 1) {
        await client.query(
          `INSERT INTO plan_task_deliverables (plan_id, task_id, name, sort_order)
           VALUES ($1, $2, $3, $4)`,
          [locked.id, newId, task.deliverables[index].name, index]
        );
        deliverableCount += 1;
      }
    }

    // 依赖：tempId → 真实 ID，去重（DB 唯一约束 predecessor+successor）
    const dependencySeen = new Set<string>();
    let dependencyCount = 0;
    for (const task of tasks) {
      const successorId = idByTemp.get(task.tempId);
      if (!successorId) continue;
      for (const dep of task.dependencies) {
        const predecessorId = idByTemp.get(dep.predecessorTempId);
        if (!predecessorId || predecessorId === successorId) continue;
        const key = `${predecessorId}:${successorId}`;
        if (dependencySeen.has(key)) continue;
        dependencySeen.add(key);
        await client.query(
          `INSERT INTO plan_task_dependencies
             (plan_id, predecessor_id, successor_id, dep_type, lag_days)
           VALUES ($1, $2, $3, $4, $5)`,
          [locked.id, predecessorId, successorId, dep.depType, dep.lagDays]
        );
        dependencyCount += 1;
      }
    }

    // 版本号 +1（乐观锁版本）
    const versionRes = await client.query<{ version: number }>(
      'UPDATE project_plans SET version = version + 1, updated_at = NOW() WHERE id = $1 RETURNING version',
      [locked.id]
    );
    const version = versionRes.rows[0].version;

    // 重算 WBS / depth
    const { rows } = await recalcAndPersistTree(client, locked.id);

    // 重算排期（自动任务按依赖前推，汇总任务由子任务汇总）
    const depsRes = await client.query<PlanDependencyRow>(
      'SELECT * FROM plan_task_dependencies WHERE plan_id = $1 ORDER BY id',
      [locked.id]
    );
    const scheduled = schedulePlan(rows, depsRes.rows, locked.calendar || {});
    const changed = new Set(scheduled.changedTaskIds);
    for (const task of scheduled.tasks) {
      if (!changed.has(task.id)) continue;
      await client.query(
        `UPDATE plan_tasks
         SET start_date = $1::date, end_date = $2::date, duration_days = $3, updated_at = NOW()
         WHERE id = $4`,
        [task.start_date ?? null, task.end_date ?? null, task.duration_days, task.id]
      );
    }

    const maxDepth = rows.reduce((max, row) => Math.max(max, Number(row.depth) || 0), 0) + 1;
    return {
      status: 'ok',
      version,
      mode: finalMode,
      created: tasks.length,
      deleted,
      dependencies: dependencyCount,
      assignees: assigneeCount,
      deliverables: deliverableCount,
      maxDepth,
    } as ApplyPlanImportResult;
  });
}
