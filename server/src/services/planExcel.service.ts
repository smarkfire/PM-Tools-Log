/**
 * 项目计划 Excel 导出 / 导入模板
 *
 * 约定：
 * - 导出列与方案 3.10 对齐：WBS、任务名称（按层级缩进）、类型、开始/结束日期、
 *   工期、进度、优先级、前置任务（WBS+类型+延隔）、资源（姓名(比例%)）、备注、交付物；
 * - 仅使用 ExcelJS 生成，不依赖任何在线服务；
 * - 文本写入前做公式注入防护（= + - @ 开头加 ' 前缀）并清理非法控制字符；
 * - 同时提供导入模板与「字段说明」Sheet，供阶段 7 的导入功能配套使用。
 */
import ExcelJS from 'exceljs';
import { queryOne } from '../config/db';
import { PlanDependencyView, PlanTaskView, PlanView } from '../types';
import { getPlanAggregate } from './plan.service';

/** Excel 导入上限（与 multer 限制保持一致） */
export const PLAN_IMPORT_MAX_BYTES = 10 * 1024 * 1024;
export const PLAN_IMPORT_MAX_ROWS = 5000;
export const PLAN_IMPORT_MAX_DEPTH = 20;
export const PLAN_IMPORT_MAX_NAME_LENGTH = 500;
export const PLAN_IMPORT_MAX_NOTES_LENGTH = 5000;
export const PLAN_IMPORT_MAX_DELIVERABLE_LENGTH = 200;
export const PLAN_IMPORT_MAX_ASSIGNEES = 50;
export const PLAN_IMPORT_MAX_DELIVERABLES = 50;
export const PLAN_IMPORT_MAX_PREDECESSORS = 50;

/** 任务类型中文标签 */
export const PLAN_TASK_TYPE_LABEL: Record<string, string> = {
  task: '任务',
  summary: '摘要',
  milestone: '里程碑',
};

/** 优先级中文标签 */
export const PLAN_PRIORITY_LABEL: Record<string, string> = {
  highest: '最高',
  high: '高',
  normal: '普通',
  low: '低',
  lowest: '最低',
  none: '无',
};

const TASK_TYPE_BY_LABEL = new Map<string, 'task' | 'summary' | 'milestone'>([
  ['任务', 'task'],
  ['task', 'task'],
  ['摘要', 'summary'],
  ['summary', 'summary'],
  ['里程碑', 'milestone'],
  ['milestone', 'milestone'],
]);

const PRIORITY_BY_LABEL = new Map<string, string>();
for (const [key, label] of Object.entries(PLAN_PRIORITY_LABEL)) {
  PRIORITY_BY_LABEL.set(label, key);
  PRIORITY_BY_LABEL.set(key, key);
}

/** 导入模板 / 导出共用的列定义 */
export interface PlanExcelColumn {
  key: string;
  header: string;
  width: number;
}

/**
 * 单元格自定义样式（与前端 PlanCellStyle 字段一致，稀疏存储）。
 * 键为列 columnKey，`__row__` 为整行样式；颜色可为 #RGB / #RRGGBB / AARRGGBB。
 */
export interface PlanCellStyle {
  fontFamily?: string;
  /** 8~48 */
  fontSize?: number;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  color?: string;
  background?: string;
  align?: 'left' | 'center' | 'right';
  wrap?: boolean;
}

/** 导出列（不含「层级」，层级由 WBS + 缩进体现） */
export const PLAN_EXPORT_COLUMNS: PlanExcelColumn[] = [
  { key: 'wbs', header: 'WBS', width: 10 },
  { key: 'name', header: '任务名称', width: 42 },
  { key: 'taskType', header: '类型', width: 10 },
  { key: 'startDate', header: '开始日期', width: 13 },
  { key: 'endDate', header: '结束日期', width: 13 },
  { key: 'duration', header: '工期(天)', width: 10 },
  { key: 'progress', header: '进度(%)', width: 9 },
  { key: 'priority', header: '优先级', width: 9 },
  { key: 'predecessors', header: '前置任务', width: 22 },
  { key: 'assignees', header: '资源', width: 26 },
  { key: 'notes', header: '备注', width: 32 },
  { key: 'deliverables', header: '交付物', width: 26 },
];

/** 导入模板列（额外提供「层级」列，便于没有 WBS 的表格表达树结构） */
export const PLAN_TEMPLATE_COLUMNS: PlanExcelColumn[] = [
  { key: 'level', header: '层级', width: 8 },
  ...PLAN_EXPORT_COLUMNS,
];

/** 解析类型标签（中文/英文，大小写不敏感）；无法识别返回 null */
export function parsePlanTaskTypeLabel(value: string): 'task' | 'summary' | 'milestone' | null {
  return TASK_TYPE_BY_LABEL.get(value.trim().toLowerCase()) || null;
}

/** 解析优先级标签；无法识别返回 null */
export function parsePlanPriorityLabel(value: string): string | null {
  return PRIORITY_BY_LABEL.get(value.trim().toLowerCase()) || null;
}

/** 清理非法 XML 控制字符，并做公式注入防护（= + - @ 开头加 ' 前缀） */
export function escapeExcelText(value: string): string {
  const cleaned = value.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
  return /^[=+\-@]/.test(cleaned) ? `'${cleaned}` : cleaned;
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

/** 本地日期 YYYY-MM-DD */
export function formatLocalDate(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/** 本地日期时间 YYYY-MM-DD HH:mm */
export function formatLocalDateTime(date: Date): string {
  return `${formatLocalDate(date)} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

/** 文件名安全化（去掉 Windows/Unix 非法字符与控制字符） */
export function sanitizeFileNamePart(value: string): string {
  return value.replace(/[\\/:*?"<>|\x00-\x1F]/g, '_').trim() || '未命名';
}

const HEADER_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FF1F4E79' },
};
const TITLE_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFDDEBF7' },
};
const SUMMARY_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFF2F2F2' },
};
const MILESTONE_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFFFF2CC' },
};
const THIN_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: 'FFBFBFBF' } },
  left: { style: 'thin', color: { argb: 'FFBFBFBF' } },
  bottom: { style: 'thin', color: { argb: 'FFBFBFBF' } },
  right: { style: 'thin', color: { argb: 'FFBFBFBF' } },
};

/** 将 #RGB / #RRGGBB / RRGGBB / AARRGGBB 归一化为 ExcelJS 使用的 ARGB；非法值返回 null */
export function normalizeExcelArgb(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  let hex = value.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]+$/.test(hex)) return null;
  if (hex.length === 3) {
    hex = hex
      .split('')
      .map((char) => char + char)
      .join('');
  }
  if (hex.length === 6) hex = `FF${hex}`;
  if (hex.length !== 8) return null;
  return hex.toUpperCase();
}

/** 归一化单元格样式：过滤非法类型/取值，颜色转为 ARGB */
export function normalizePlanCellStyle(raw: unknown): PlanCellStyle {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const source = raw as Record<string, unknown>;
  const style: PlanCellStyle = {};
  if (typeof source.fontFamily === 'string' && source.fontFamily.trim()) {
    style.fontFamily = source.fontFamily.trim().slice(0, 120);
  }
  if (typeof source.fontSize === 'number' && Number.isFinite(source.fontSize)) {
    style.fontSize = Math.min(48, Math.max(8, Math.round(source.fontSize)));
  }
  for (const key of ['bold', 'italic', 'underline', 'strike', 'wrap'] as const) {
    if (typeof source[key] === 'boolean') style[key] = source[key] as boolean;
  }
  const color = normalizeExcelArgb(source.color);
  if (color) style.color = color;
  const background = normalizeExcelArgb(source.background);
  if (background) style.background = background;
  if (source.align === 'left' || source.align === 'center' || source.align === 'right') {
    style.align = source.align;
  }
  return style;
}

/**
 * 导出列 key → 单元格样式可能使用的列 key。
 * 前端列 key（type/durationDays/predecessor）排在后面，命中时优先生效。
 */
const EXPORT_COLUMN_STYLE_KEYS: Record<string, string[]> = {
  wbs: ['wbs'],
  name: ['name'],
  taskType: ['taskType', 'type'],
  startDate: ['startDate'],
  endDate: ['endDate'],
  duration: ['duration', 'durationDays'],
  progress: ['progress'],
  priority: ['priority'],
  predecessors: ['predecessors', 'predecessor'],
  assignees: ['assignees'],
  notes: ['notes'],
  deliverables: ['deliverables'],
};

/** 读取任务的 cell_styles（容错非对象值） */
function readCellStyleMap(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** 解析导出列对应的单元格级样式（列 key 兼容前端与导出两套命名） */
function resolveColumnCellStyle(
  styleMap: Record<string, unknown>,
  columnKey: string
): PlanCellStyle {
  const keys = EXPORT_COLUMN_STYLE_KEYS[columnKey] || [columnKey];
  let style: PlanCellStyle = {};
  for (const key of keys) {
    style = { ...style, ...normalizePlanCellStyle(styleMap[key]) };
  }
  return style;
}

/**
 * 应用单元格样式：行级为默认，单元格级覆盖行级；自定义字段优先于
 * 里程碑/汇总行的默认底色与加粗，未设置字段保留默认。
 */
function applyPlanCellStyle(
  cell: ExcelJS.Cell,
  defaults: {
    bold: boolean;
    fill?: ExcelJS.Fill;
    horizontal: ExcelJS.Alignment['horizontal'];
    wrapText: boolean;
  },
  rowStyle: PlanCellStyle,
  cellStyle: PlanCellStyle
): void {
  const style: PlanCellStyle = { ...rowStyle, ...cellStyle };

  const font: Partial<ExcelJS.Font> = {};
  if (defaults.bold) font.bold = true;
  if (style.fontFamily) font.name = style.fontFamily;
  if (style.fontSize) font.size = style.fontSize;
  if (style.bold !== undefined) font.bold = style.bold;
  if (style.italic !== undefined) font.italic = style.italic;
  if (style.underline !== undefined) font.underline = style.underline;
  if (style.strike !== undefined) font.strike = style.strike;
  if (style.color) font.color = { argb: style.color };
  if (Object.keys(font).length > 0) cell.font = font;

  if (style.background) {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: style.background } };
  } else if (defaults.fill) {
    cell.fill = defaults.fill;
  }

  cell.alignment = {
    vertical: 'middle',
    horizontal: style.align || defaults.horizontal,
    wrapText: style.wrap !== undefined ? style.wrap : defaults.wrapText,
  };
}

/** 相邻列字母（用于合并标题单元格） */
function columnLetter(index: number): string {
  let value = index;
  let result = '';
  while (value > 0) {
    const mod = (value - 1) % 26;
    result = String.fromCharCode(65 + mod) + result;
    value = Math.floor((value - 1) / 26);
  }
  return result;
}

/** 写标题行（合并 + 样式） */
function writeTitleRow(worksheet: ExcelJS.Worksheet, title: string, columnCount: number): void {
  const row = worksheet.getRow(1);
  row.height = 26;
  const cell = row.getCell(1);
  cell.value = escapeExcelText(title);
  cell.font = { bold: true, size: 13, color: { argb: 'FF1F4E79' } };
  cell.alignment = { vertical: 'middle', horizontal: 'left' };
  cell.fill = TITLE_FILL;
  if (columnCount > 1) {
    worksheet.mergeCells(1, 1, 1, columnCount);
  }
  for (let col = 1; col <= columnCount; col += 1) {
    row.getCell(col).fill = TITLE_FILL;
    row.getCell(col).border = THIN_BORDER;
  }
}

/** 写表头行（冻结由调用方统一设置） */
function writeHeaderRow(
  worksheet: ExcelJS.Worksheet,
  columns: PlanExcelColumn[],
  rowNumber: number
): void {
  const row = worksheet.getRow(rowNumber);
  row.height = 22;
  columns.forEach((column, index) => {
    const cell = row.getCell(index + 1);
    cell.value = column.header;
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
    cell.fill = HEADER_FILL;
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = THIN_BORDER;
  });
}

/** 应用列宽 */
function applyColumnWidths(worksheet: ExcelJS.Worksheet, columns: PlanExcelColumn[]): void {
  columns.forEach((column, index) => {
    worksheet.getColumn(index + 1).width = column.width;
  });
}

/** 构建「字段说明」Sheet */
function writeFieldGuideSheet(workbook: ExcelJS.Workbook): void {
  const sheet = workbook.addWorksheet('字段说明');
  const columns = [
    { header: '列名', width: 14 },
    { header: '是否必填', width: 10 },
    { header: '说明', width: 62 },
    { header: '示例', width: 24 },
  ];
  sheet.getRow(1).values = columns.map((c) => c.header);
  sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  sheet.getRow(1).fill = HEADER_FILL;
  sheet.getRow(1).alignment = { vertical: 'middle', horizontal: 'center' };
  columns.forEach((c, index) => {
    sheet.getColumn(index + 1).width = c.width;
    sheet.getRow(1).getCell(index + 1).border = THIN_BORDER;
  });
  sheet.views = [{ state: 'frozen', ySplit: 1 }];

  const rows: Array<[string, string, string, string]> = [
    ['层级', '否', '1/2/3…，与 WBS 二选一；两者同时存在时以层级为准，WBS 仅做一致性校验', '2'],
    ['WBS', '否', '任务编号，用于前置任务引用；导入后由系统重新生成', '1.2'],
    ['任务名称', '是', `任务名称，最长 ${PLAN_IMPORT_MAX_NAME_LENGTH} 字符`, '需求调研'],
    ['类型', '否', '任务 / 摘要 / 里程碑，留空时为任务（有子任务则自动视为摘要）', '任务'],
    ['开始日期', '否', 'YYYY-MM-DD；结束日期不得早于开始日期', '2026-12-01'],
    ['结束日期', '否', 'YYYY-MM-DD', '2026-12-05'],
    ['工期(天)', '否', '工作日天数，非负；里程碑固定为 0；留空时按起止日期推算', '5'],
    ['进度(%)', '否', '0-100 的数值', '30'],
    ['优先级', '否', '最高 / 高 / 普通 / 低 / 最低 / 无，默认无', '普通'],
    ['前置任务', '否', 'WBS+类型+延隔，如 1.2FS+2；多个用分号分隔；类型缺省 FS，延隔缺省 0', '1.1FS+0'],
    ['资源', '否', '姓名或用户名(比例%)；必须是项目成员；多个用分号分隔；重名请使用用户名', '张三(100%)'],
    ['备注', '否', `最长 ${PLAN_IMPORT_MAX_NOTES_LENGTH} 字符`, '与干系人确认范围'],
    ['交付物', '否', '多个用分号分隔，每个最长 200 字符', '调研报告'],
  ];
  rows.forEach((values, rowIndex) => {
    const row = sheet.getRow(rowIndex + 2);
    values.forEach((value, colIndex) => {
      const cell = row.getCell(colIndex + 1);
      cell.value = escapeExcelText(value);
      cell.border = THIN_BORDER;
      cell.alignment = { vertical: 'top', wrapText: colIndex === 2 };
    });
  });

  const noteRow = sheet.getRow(rows.length + 3);
  noteRow.getCell(1).value = '导入规则';
  noteRow.getCell(1).font = { bold: true, color: { argb: 'FF1F4E79' } };
  const notes = [
    '仅支持 .xlsx 文件，大小不超过 10MB，数据行不超过 5000 行，层级不超过 20 层。',
    '层级不能跳级（例如上一行为 1 级，下一行不能直接为 3 级）；WBS 不可重复。',
    '前置任务必须引用表格中已存在的 WBS，且依赖关系不能成环。',
    '资源必须是当前项目成员；同名成员请填写唯一用户名。',
    '导入分「预览」和「确认」两步；默认追加到现有计划，覆盖模式必须显式二次确认。',
    '公式单元格只读取 Excel 保存的缓存值，不会执行公式。',
  ];
  notes.forEach((note, index) => {
    const row = sheet.getRow(rows.length + 4 + index);
    row.getCell(1).value = `${index + 1}.`;
    row.getCell(2).value = escapeExcelText(note);
    sheet.mergeCells(row.number, 2, row.number, 4);
    row.getCell(2).alignment = { vertical: 'top', wrapText: true };
  });
}

/** 导出入参 */
export interface PlanExcelExportInput {
  projectName: string;
  plan: PlanView;
  tasks: PlanTaskView[];
  dependencies: PlanDependencyView[];
  exportedAt?: Date;
}

/** 格式化前置任务列：WBS + 类型 + 延隔，多个用分号分隔 */
function buildPredecessorText(
  taskId: number,
  dependencies: PlanDependencyView[],
  wbsById: Map<number, string>
): string {
  const parts: string[] = [];
  for (const dep of dependencies) {
    if (dep.successorId !== taskId) continue;
    const wbs = wbsById.get(dep.predecessorId);
    if (!wbs) continue;
    const lag = Math.trunc(Number(dep.lagDays) || 0);
    parts.push(`${wbs}${dep.depType}${lag >= 0 ? '+' : ''}${lag}`);
  }
  return parts.join('; ');
}

/** 生成导出工作簿 Buffer */
export async function buildPlanExcelBuffer(input: PlanExcelExportInput): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'MateLog';
  workbook.created = input.exportedAt || new Date();

  const sheet = workbook.addWorksheet('项目计划', {
    views: [{ state: 'frozen', ySplit: 2 }],
  });
  applyColumnWidths(sheet, PLAN_EXPORT_COLUMNS);

  const exportedAt = input.exportedAt || new Date();
  writeTitleRow(
    sheet,
    `项目名称：${input.projectName}    计划名称：${input.plan.name}    导出时间：${formatLocalDateTime(exportedAt)}`,
    PLAN_EXPORT_COLUMNS.length
  );
  writeHeaderRow(sheet, PLAN_EXPORT_COLUMNS, 2);

  const childCount = new Map<number, number>();
  for (const task of input.tasks) {
    if (task.parentId !== null) {
      childCount.set(task.parentId, (childCount.get(task.parentId) || 0) + 1);
    }
  }
  const wbsById = new Map<number, string>(input.tasks.map((task) => [task.id, task.wbsCode]));

  let rowNumber = 3;
  for (const task of input.tasks) {
    const row = sheet.getRow(rowNumber);
    const isMilestone = task.taskType === 'milestone';
    const isSummary = task.taskType === 'summary' || (childCount.get(task.id) || 0) > 0;
    const values: Array<string | number | null> = [
      task.wbsCode,
      escapeExcelText(task.name),
      PLAN_TASK_TYPE_LABEL[task.taskType] || '任务',
      task.startDate || '',
      task.endDate || '',
      isMilestone ? 0 : Number(task.durationDays) || 0,
      Number(task.progress) || 0,
      PLAN_PRIORITY_LABEL[task.priority] || '无',
      buildPredecessorText(task.id, input.dependencies, wbsById),
      task.assignees
        .map(
          (assignee) =>
            `${escapeExcelText(assignee.displayName || assignee.username || '')}(${Number(assignee.allocationPct) || 0}%)`
        )
        .join('; '),
      task.notes ? escapeExcelText(task.notes) : '',
      task.deliverables.map((item) => escapeExcelText(item.name)).join('; '),
    ];

    // 行级样式作为默认，单元格级样式覆盖行级
    const styleMap = readCellStyleMap(task.cellStyles);
    const rowStyle = normalizePlanCellStyle(styleMap.__row__);
    const defaultFill = isMilestone ? MILESTONE_FILL : isSummary ? SUMMARY_FILL : undefined;

    values.forEach((value, index) => {
      const cell = row.getCell(index + 1);
      cell.value = value;
      cell.border = THIN_BORDER;
      applyPlanCellStyle(
        cell,
        {
          bold: isMilestone || isSummary,
          fill: defaultFill,
          horizontal: index === 1 || index === 9 || index === 10 || index === 11 ? 'left' : 'center',
          wrapText: index === 1 || index === 8 || index === 9 || index === 10 || index === 11,
        },
        rowStyle,
        resolveColumnCellStyle(styleMap, PLAN_EXPORT_COLUMNS[index].key)
      );
    });
    // 任务名称按层级缩进（保留自定义的字体/对齐）
    const nameCell = row.getCell(2);
    nameCell.alignment = { ...nameCell.alignment, indent: Math.min(task.depth, 10) };
    row.getCell(6).numFmt = '0.##';
    row.getCell(7).numFmt = '0"%"';

    row.height = 20;
    rowNumber += 1;
  }

  writeFieldGuideSheet(workbook);
  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer);
}

/**
 * 导出项目计划：读取项目名 + 计划聚合数据并生成文件名。
 * 项目不存在返回 null（权限由控制器先行校验）。
 */
export async function buildProjectPlanExport(
  projectId: number,
  userId: number
): Promise<{ buffer: Buffer; fileName: string } | null> {
  const project = await queryOne<{ name: string }>('SELECT name FROM projects WHERE id = $1', [
    projectId,
  ]);
  if (!project) return null;
  const aggregate = await getPlanAggregate(projectId, userId);
  if (!aggregate) return null;

  const buffer = await buildPlanExcelBuffer({
    projectName: project.name,
    plan: aggregate.plan,
    tasks: aggregate.tasks,
    dependencies: aggregate.dependencies,
  });
  const datePart = formatLocalDate(new Date()).replace(/-/g, '');
  const fileName = `项目计划_${sanitizeFileNamePart(project.name)}_${datePart}.xlsx`;
  return { buffer, fileName };
}

/** 生成导入模板 Buffer（含示例行与字段说明） */
export async function buildPlanTemplateBuffer(): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'MateLog';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet('项目计划', {
    views: [{ state: 'frozen', ySplit: 2 }],
  });
  applyColumnWidths(sheet, PLAN_TEMPLATE_COLUMNS);
  writeTitleRow(
    sheet,
    '项目计划导入模板（仅支持 .xlsx，≤10MB，≤5000 行；请删除示例行后填写）',
    PLAN_TEMPLATE_COLUMNS.length
  );
  writeHeaderRow(sheet, PLAN_TEMPLATE_COLUMNS, 2);

  const examples: Array<Array<string | number>> = [
    [1, '1', '示例：项目启动', '摘要', '2026-12-01', '2026-12-05', 5, 0, '普通', '', '', '请删除示例行后填写', ''],
    [2, '1.1', '示例：需求调研', '任务', '2026-12-01', '2026-12-03', 3, 30, '普通', '', '张三(100%)', '', '调研报告'],
    [2, '1.2', '示例：方案评审', '里程碑', '2026-12-05', '2026-12-05', 0, 0, '高', '1.1FS+0', '', '', '评审纪要'],
    [1, '2', '示例：开发实施', '摘要', '2026-12-08', '2026-12-18', 9, 0, '普通', '', '', '', ''],
  ];
  examples.forEach((values, index) => {
    const row = sheet.getRow(3 + index);
    values.forEach((value, colIndex) => {
      const cell = row.getCell(colIndex + 1);
      cell.value = value;
      cell.border = THIN_BORDER;
      cell.alignment = {
        vertical: 'middle',
        horizontal: colIndex === 2 || colIndex === 10 || colIndex === 11 || colIndex === 12 ? 'left' : 'center',
        wrapText: colIndex === 2 || colIndex === 10 || colIndex === 11 || colIndex === 12,
      };
      cell.font = { italic: true, color: { argb: 'FF808080' } };
    });
    row.getCell(7).numFmt = '0.##';
    row.getCell(8).numFmt = '0"%"';
    row.height = 20;
  });

  writeFieldGuideSheet(workbook);
  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer);
}
