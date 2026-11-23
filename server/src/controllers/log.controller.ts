/**
 * 工作日志控制器
 *
 * 权限规则（数据范围）：
 * - 项目总监：查看所有日志
 * - 项目经理：查看所管辖项目全部成员的日志
 * - 小组长：查看本小组成员的日志
 * - 组员：仅查看自己的日志
 */
import { Request, Response } from 'express';
import ExcelJS from 'exceljs';
import { queryMany, queryOne } from '../config/db';
import { success, fail } from '../utils/response';
import { getDataScope } from '../services/permission.service';
import { chat, chatStream, AiProvider, ChatMessage } from '../services/ai.service';
import { getUserAiConfig } from '../services/config.service';
import { getEffectivePrompt } from '../services/prompt.service';

/** 日志的小组标记项（groupId + 该组投入工时） */
interface LogGroupInput {
  groupId: number;
  hours?: number | null;
}

/**
 * 校验日志的小组标记：
 * - 必须关联项目；所有用户均可标记（能选到该项目即可见该项目）
 * - 所标记的小组必须属于该项目
 */
async function validateLogGroups(
  userId: number,
  projectId: number | null,
  groups: LogGroupInput[]
): Promise<string | null> {
  if (!Array.isArray(groups) || groups.length === 0) return null;
  if (!projectId) return '日志未关联项目，不能标记小组';
  const ids = groups.map((g) => g.groupId);
  if (ids.some((i) => typeof i !== 'number')) return '小组参数无效';
  const valid = await queryMany<{ id: number }>(
    'SELECT id FROM project_groups WHERE id = ANY($1::int[]) AND project_id = $2',
    [ids, projectId]
  );
  if (valid.length !== new Set(ids).size) return '存在无效的小组（必须属于日志所选项目）';
  return null;
}

/**
 * 同步日志的小组标记（重建 work_log_groups 记录）
 * 每组未填工时时按总工时均摊
 */
async function syncLogGroups(
  logId: number,
  groups: LogGroupInput[],
  totalHours: number | null
): Promise<void> {
  await queryOne('DELETE FROM work_log_groups WHERE log_id = $1', [logId]);
  if (!Array.isArray(groups) || groups.length === 0) return;
  const n = groups.length;
  for (const g of groups) {
    const gh =
      g.hours != null
        ? g.hours
        : totalHours != null
          ? Math.round((totalHours / n) * 10) / 10
          : null;
    await queryOne('INSERT INTO work_log_groups (log_id, group_id, hours) VALUES ($1, $2, $3)', [
      logId,
      g.groupId,
      gh,
    ]);
  }
}

/** 日志列表/详情通用的小组标记聚合子查询 */
const GROUP_MARKS_SUBSQL = `COALESCE((
    SELECT json_agg(json_build_object('groupId', wlg.group_id, 'groupName', pg.name, 'hours', wlg.hours) ORDER BY wlg.group_id)
    FROM work_log_groups wlg
    JOIN project_groups pg ON pg.id = wlg.group_id
    WHERE wlg.log_id = wl.id
  ), '[]'::json) AS group_marks`;

/**
 * 查询用户在"填写日志.新版"下拉框选中的自定义日志优化提示词
 * @returns 提示词内容；未选择或所选提示词无效（不存在 / 非本人 / 类型不符）时返回 null
 */
async function getSelectedLogPrompt(userId: number, promptId: unknown): Promise<string | null> {
  const id = Number(promptId);
  if (!id || Number.isNaN(id)) return null;
  const row = await queryOne<{ content: string }>(
    `SELECT content FROM user_prompts WHERE id = $1 AND user_id = $2 AND type = 'log_optimize'`,
    [id, userId]
  );
  return row?.content || null;
}

/**
 * 新版填报选中自定义提示词时追加的生成与质检工作协议：
 * 无论用户选择哪种提示词，多轮澄清、评分与 ===JSON=== 结构化输出流程保持不变
 */
const ASSIST_PROTOCOL_APPENDIX = `【生成与质检工作协议】（在上方提示词的基础上执行；交互与输出格式以本协议为准）
1. 工作流程：结合今日待办（如有）与用户补充，按上方提示词的模板与要求生成日志草稿 → 按下方评分标准质检打分 → 低于 80 分通过 questions 向用户提问补全，用户补充后重新生成、重新检查 → 达到 80 分及以上输出优化定稿。待办为空时，先按上方提示词生成一份结构完整的草稿骨架，并通过 questions 请用户补充缺失信息。
2. 【评分标准】满分 100 分，评分要严格，宁低勿高，按缺失比例扣分，分两个维度：
一、规范符合度 40 分：
- 结构层级正确 10 分：日志结构符合上方提示词要求的模板与层级
- 投入时长明确 10 分：写明当天投入工时（模板无此要求时按符合计分）
- 明日计划 10 分：给出后续工作安排（模板无此要求时按符合计分）
- 问题与风险 10 分：如实给出（确实没有可写"无"，不扣分；模板无此要求时按符合计分）
二、事项质量 60 分：每条事项按以下五条标准逐条核对（每条事项 12 分基准，五条全满足得满分），全部事项取平均后折算为 60 分制：
① 有具体对象：对象融进句子（模块/页面/接口/文档/Bug号）
② 有具体动作与成果/数据：尽量量化、可验证，如实说明不硬造；进展状态仅在待办执行情况或用户补充明确说明时写入
③ 一条一件事：不把多件事挤在一条里
④ 写结果不写过程：直接写最终结论，排查类写根因
⑤ 符合上方提示词强调的要素与风格
笼统表述（"处理了一些工作""继续做""修 Bug"无对象）按条重扣。
评分必须先在思考中逐项计算（结构层级 X/10、投入时长 X/10、明日计划 X/10、问题风险 X/10、事项质量 X/60），score 为各项之和；同一篇日志只要内容相同，无论评多少次（包括保存前的二次质检）都应得到相同的分数，不得因复检而额外从严
3. 【交互规则】绝不编造待办与补充中没有的事实；用户没说的成果要么问，要么标注缺失，可基于待办内容做合理归纳。questions 中 field 用于归类（content 事项内容 / hours 工时 / group 小组归属 / project 项目 / tomorrow 明日计划 / risk 问题风险），options 可为空数组表示需用户自由输入；options 只列真实、互斥的候选项，禁止输出"其他 / 自行填写 / 以上都"类兜底选项（系统界面已自动提供自由填写入口）；不要输出与任务无关的解释。
4. 【输出格式】你的回复分两部分，缺一不可：
第一部分：think——用自然语言简明展示你的思考与检查过程（会实时展示给用户）。
然后单独一行输出分隔符：===JSON===
第二部分：一个 JSON 对象（不要用 Markdown 代码块包裹）：
{"action":"continue","score":65,"summary":"检查结论（当前得分与主要失分点，一两句话）","questions":[{"field":"content","question":"问题描述","options":["选项A","选项B"]}],"result":null}
或（分数达到 80 及以上时）：
{"action":"done","score":85,"summary":"检查结论一句话","questions":[],"result":{"projects":["识别出的项目名称"],"content":"按上方提示词模板生成的完整 Markdown 日志正文","hours":8,"groups":[{"name":"小组名"}]}}
说明：score 为 0~100 的整数，保存进日志作为质检得分。result.content 用 \\n 表示换行；result.projects 为日志中出现的全部项目名称列表（与【参与的项目与小组】清单逐一核对，完全一致，不使用别名简写；无项目信息时为空数组）；hours 为当天在各项目的总投入工时（数字）；groups 为日志中涉及的小组名称列表（同样与清单核对，无小组时为空数组）。`;

/** 新版填报选中自定义提示词时，保存前二次质检追加的评分协议 */
const REVIEW_PROTOCOL_APPENDIX = `【质检评分标准】（对日志终稿复检时按此标准打分，仅打分与给建议，不改写日志）
一、规范符合度 40 分：
- 结构层级正确 10 分：日志结构符合上方提示词要求的模板与层级
- 投入时长明确 10 分（模板无此要求时按符合计分）
- 明日计划 10 分（模板无此要求时按符合计分）
- 问题与风险 10 分（如实写"无"不扣分；模板无此要求时按符合计分）
二、事项质量 60 分：每条事项 12 分基准，五条标准：① 有具体对象（融进句子）② 有具体动作与成果/数据（尽量量化，不硬造；进展状态仅在原文或用户补充明确时写入）③ 一条一件事 ④ 写结果不写过程（排查类写根因）⑤ 符合上方提示词强调的要素与风格。笼统表述按条重扣。
评分必须先在思考中逐项计算（结构层级 X/10、投入时长 X/10、明日计划 X/10、问题风险 X/10、事项质量 X/60），score 为各项之和；同一篇日志只要内容相同，无论评多少次都应得到相同的分数。`;

/**
 * 日志列表查询条件构建（列表与导出共用，保证数据权限一致）
 * 返回 error 时表示无权限（调用方直接返回 403）
 */
async function buildLogListConditions(
  currentUserId: number,
  q: any
): Promise<{ whereClause: string; params: any[]; error?: string }> {
  const scope = await getDataScope(currentUserId);

  const conditions: string[] = [];
  const params: any[] = [];

  // 数据权限过滤：权限内用户的日志 + 标记了我所辖小组的日志（跨组协作可见）
  if (scope.type !== 'all') {
    if (scope.ledGroupIds && scope.ledGroupIds.length > 0) {
      params.push(scope.userIds);
      const userParamIdx = params.length;
      params.push(scope.ledGroupIds);
      conditions.push(
        `(wl.user_id = ANY($${userParamIdx}::int[]) OR wl.id IN (SELECT log_id FROM work_log_groups WHERE group_id = ANY($${params.length}::int[])))`
      );
    } else {
      params.push(scope.userIds);
      conditions.push(`wl.user_id = ANY($${params.length}::int[])`);
    }
  }

  const { projectId, userId, startDate, endDate, keyword, source } = q;
  if (source) {
    params.push(String(source));
    conditions.push(`wl.source = $${params.length}`);
  }
  if (projectId) {
    params.push(parseInt(projectId as string, 10));
    conditions.push(`wl.project_id = $${params.length}`);
  }
  if (userId) {
    // 查看指定用户日志前先校验权限（含跨组标记：对方有日志标记了我所辖小组即可按人筛选）
    const targetUserId = parseInt(userId as string, 10);
    if (targetUserId !== currentUserId && !(scope.userIds?.includes(targetUserId) || scope.type === 'all')) {
      let crossGroupVisible = false;
      if (scope.ledGroupIds && scope.ledGroupIds.length > 0) {
        const marked = await queryOne(
          `SELECT 1 FROM work_log_groups wlg
           JOIN work_logs wl ON wl.id = wlg.log_id
           WHERE wl.user_id = $1 AND wlg.group_id = ANY($2::int[])
           LIMIT 1`,
          [targetUserId, scope.ledGroupIds]
        );
        crossGroupVisible = !!marked;
      }
      if (!crossGroupVisible) {
        return { whereClause: '', params: [], error: '无权限查看该用户的日志' };
      }
    }
    params.push(targetUserId);
    conditions.push(`wl.user_id = $${params.length}`);
  }
  if (startDate) {
    params.push(startDate);
    conditions.push(`wl.log_date >= $${params.length}`);
  }
  if (endDate) {
    params.push(endDate);
    conditions.push(`wl.log_date <= $${params.length}`);
  }
  if (keyword) {
    params.push(`%${keyword}%`);
    conditions.push(`(wl.content ILIKE $${params.length} OR wl.optimized_content ILIKE $${params.length})`);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  return { whereClause, params };
}

/**
 * 查询日志列表（按数据权限过滤）
 * GET /api/logs?projectId=&userId=&startDate=&endDate=&keyword=&page=&pageSize=
 */
export async function listLogs(req: Request, res: Response) {
  const currentUserId = req.authUser!.id;
  const { whereClause, params, error } = await buildLogListConditions(currentUserId, req.query);
  if (error) {
    res.status(403).json(fail(error, 403));
    return;
  }

  const { page, pageSize } = req.query;
  const pageNum = Math.max(1, parseInt((page as string) || '1', 10));
  const size = Math.min(100, Math.max(1, parseInt((pageSize as string) || '20', 10)));

  const totalRes = await queryOne<{ cnt: number }>(
    `SELECT COUNT(*)::int AS cnt FROM work_logs wl ${whereClause}`,
    params
  );
  const logs = await queryMany(
    `SELECT wl.*, u.display_name AS user_name, u.username, p.name AS project_name,
       ${GROUP_MARKS_SUBSQL},
       COALESCE((
         SELECT a.status FROM edit_approvals a
         WHERE a.user_id = wl.user_id AND a.target_type = 'log' AND a.target_id = wl.id
           AND a.status IN ('pending', 'approved')
         ORDER BY CASE a.status WHEN 'approved' THEN 0 ELSE 1 END, a.id DESC
         LIMIT 1
       ), 'none') AS edit_approval_status
     FROM work_logs wl
     JOIN users u ON u.id = wl.user_id
     LEFT JOIN projects p ON p.id = wl.project_id
     ${whereClause}
     ORDER BY wl.log_date DESC, wl.id DESC
     LIMIT ${size} OFFSET ${(pageNum - 1) * size}`,
    params
  );

  res.json(success({ list: logs, total: totalRes?.cnt || 0, page: pageNum, pageSize: size }));
}

/**
 * 导出日志为 Excel（与列表同一套数据权限和筛选条件，上限 5000 行）
 * GET /api/logs/export?projectId=&userId=&startDate=&endDate=&keyword=
 */
export async function exportLogs(req: Request, res: Response) {
  const currentUserId = req.authUser!.id;
  const { whereClause, params, error } = await buildLogListConditions(currentUserId, req.query);
  if (error) {
    res.status(403).json(fail(error, 403));
    return;
  }

  const logs = await queryMany(
    `SELECT wl.log_date, wl.hours, wl.content, wl.optimized_content, wl.created_at,
            u.display_name AS user_name, u.username, p.name AS project_name,
            ${GROUP_MARKS_SUBSQL}
     FROM work_logs wl
     JOIN users u ON u.id = wl.user_id
     LEFT JOIN projects p ON p.id = wl.project_id
     ${whereClause}
     ORDER BY wl.log_date DESC, wl.id DESC
     LIMIT 5000`,
    params
  );

  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('工作日志');
  sheet.columns = [
    { header: '日期', key: 'date', width: 12 },
    { header: '姓名', key: 'name', width: 12 },
    { header: '工号', key: 'username', width: 12 },
    { header: '所属项目', key: 'project', width: 36 },
    { header: '工时(h)', key: 'hours', width: 9 },
    { header: '小组标记', key: 'groups', width: 24 },
    { header: '日志内容', key: 'content', width: 80 },
    { header: '提交时间', key: 'created', width: 20 },
  ];
  sheet.getRow(1).font = { bold: true };

  const num = (v: unknown): number | null => (v == null ? null : Number(v));
  for (const l of logs) {
    const marks = Array.isArray(l.group_marks) ? l.group_marks : [];
    sheet.addRow({
      date: fmtDayText(l.log_date),
      name: l.user_name,
      username: l.username,
      project: l.project_name || '',
      hours: num(l.hours),
      groups: marks.map((m: any) => `${m.groupName}${m.hours != null ? `(${m.hours}h)` : ''}`).join('、'),
      content: l.optimized_content || l.content || '',
      created: l.created_at ? new Date(l.created_at).toLocaleString('zh-CN', { hour12: false }) : '',
    });
  }

  const filename = `工作日志_${fmtDayText(new Date())}.xlsx`;
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="logs.xlsx"; filename*=UTF-8''${encodeURIComponent(filename)}`
  );
  await workbook.xlsx.write(res);
  res.end();
}

/** 日期统一格式化为 YYYY-MM-DD（pg DATE 列返回 Date 对象） */
function fmtDayText(v: unknown): string {
  if (v instanceof Date) {
    const y = v.getFullYear();
    const m = String(v.getMonth() + 1).padStart(2, '0');
    const d = String(v.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return String(v);
}

/**
 * 获取日志详情
 * GET /api/logs/:id
 */
export async function getLog(req: Request, res: Response) {
  const currentUserId = req.authUser!.id;
  const logId = parseInt(req.params.id, 10);
  const log = await queryOne(
    `SELECT wl.*, u.display_name AS user_name, p.name AS project_name,
       ${GROUP_MARKS_SUBSQL}
     FROM work_logs wl JOIN users u ON u.id = wl.user_id
     LEFT JOIN projects p ON p.id = wl.project_id
     WHERE wl.id = $1`,
    [logId]
  );
  if (!log) {
    res.status(404).json(fail('日志不存在'));
    return;
  }
  const scope = await getDataScope(currentUserId);
  if (scope.type !== 'all' && !scope.userIds?.includes(log.user_id)) {
    // 非权限内用户写的日志：若标记了我所辖的小组，仍可见（跨组协作）
    let markedMine = false;
    if (scope.ledGroupIds && scope.ledGroupIds.length > 0) {
      const marked = await queryOne(
        'SELECT 1 FROM work_log_groups WHERE log_id = $1 AND group_id = ANY($2::int[]) LIMIT 1',
        [logId, scope.ledGroupIds]
      );
      markedMine = !!marked;
    }
    if (!markedMine) {
      res.status(403).json(fail('无权限查看该日志', 403));
      return;
    }
  }
  res.json(success(log));
}

/**
 * 创建/更新日志（仅限本人，一天一篇，重复提交则更新）
 * 编辑规则：日志日期在本周内可自由修改；跨周修改需已获上级审批通过的申请
 * POST /api/logs
 */
export async function saveLog(req: Request, res: Response) {
  const userId = req.authUser!.id;
  const { logDate, projectId, content, optimizedContent, aiProvider, hours, groups, source, aiScore } =
    req.body || {};
  if (!logDate || !content?.trim()) {
    res.status(400).json(fail('日志日期和内容为必填项'));
    return;
  }
  // 所属项目：旧版填报必填；新版（source=v2）一天一条日志，项目信息在日志内容中，允许为空
  const isV2 = source === 'v2';
  const scoreValue = typeof aiScore === 'number' && aiScore >= 0 && aiScore <= 100 ? Math.round(aiScore) : null;
  if (!isV2 && !projectId) {
    res.status(400).json(fail('所属项目为必填项'));
    return;
  }
  // 小组标记校验（未传 groups 时不改动既有标记）
  const groupsProvided = groups !== undefined;
  if (groupsProvided) {
    const groupErr = await validateLogGroups(userId, projectId || null, groups);
    if (groupErr) {
      res.status(400).json(fail(groupErr));
      return;
    }
    // 各小组工时之和不能大于当天总工时（未填写的组按总工时均摊估算，与保存逻辑一致）
    const n = (groups as LogGroupInput[]).length;
    if (n > 0 && typeof hours === 'number') {
      const even = Math.round((hours / n) * 10) / 10;
      const sum = (groups as LogGroupInput[]).reduce(
        (s, g) => s + (typeof g.hours === 'number' ? g.hours : even),
        0
      );
      if (Math.round(sum * 10) / 10 > hours) {
        res.status(400).json(fail(`各小组工时之和（${Math.round(sum * 10) / 10}h）不能大于当天总工时（${hours}h）`));
        return;
      }
    }
  }
  const existing = await queryOne(
    'SELECT id FROM work_logs WHERE user_id = $1 AND log_date = $2',
    [userId, logDate]
  );
  if (!existing) {
    // 新建日志：仅可填写本周内（周一至周日）的日期（跨周的历史修改需走审批流程）
    const weekCheck = await queryOne<{ ok: boolean }>(
      `SELECT ($1::date >= date_trunc('week', CURRENT_DATE)::date
               AND $1::date < (date_trunc('week', CURRENT_DATE) + INTERVAL '7 days')::date) AS ok`,
      [logDate]
    );
    if (!weekCheck?.ok) {
      res.status(400).json(fail('只能填写本周（周一至周日）内的日志，历史周需按审批流程处理'));
      return;
    }
  }
  if (existing) {
    // 跨周修改校验：非本周的日志需审批（项目总监除外）
    const editable = await queryOne<{ in_week: boolean }>(
      `SELECT (log_date >= date_trunc('week', CURRENT_DATE)::date) AS in_week
       FROM work_logs WHERE id = $1`,
      [existing.id]
    );
    if (!editable?.in_week) {
      const meRole = await queryOne<{ role: string }>('SELECT role FROM users WHERE id = $1', [userId]);
      if (meRole?.role !== 'director' && meRole?.role !== 'admin') {
        const approval = await queryOne<{ id: number }>(
          `SELECT id FROM edit_approvals
           WHERE user_id = $1 AND target_type = 'log' AND target_id = $2 AND status = 'approved'
           LIMIT 1`,
          [userId, existing.id]
        );
        if (!approval) {
          res.status(403).json(fail('该日志已超过本周，修改需先提交申请并经上级审批', 403));
          return;
        }
        // 审批通过后仅允许修改一次，用完即失效
        await queryOne(`UPDATE edit_approvals SET status = 'used' WHERE id = $1`, [approval.id]);
      }
    }
    const updated = await queryOne(
      `UPDATE work_logs SET content = $1, optimized_content = $2, ai_provider = $3,
         hours = $4, project_id = $5, source = $6, ai_score = $7, updated_at = NOW()
       WHERE id = $8 RETURNING *`,
      [
        content,
        optimizedContent || null,
        aiProvider || null,
        hours || null,
        projectId || null,
        isV2 ? 'v2' : 'v1',
        scoreValue,
        existing.id,
      ]
    );
    if (groupsProvided) {
      await syncLogGroups(existing.id, groups, hours ?? null);
    }
    res.json(success(updated, '日志已更新'));
    return;
  }
  const created = await queryOne(
    `INSERT INTO work_logs (user_id, project_id, log_date, content, optimized_content, ai_provider, hours, source, ai_score)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
    [
      userId,
      projectId || null,
      logDate,
      content,
      optimizedContent || null,
      aiProvider || null,
      hours || null,
      isV2 ? 'v2' : 'v1',
      scoreValue,
    ]
  );
  if (groupsProvided) {
    await syncLogGroups(created!.id, groups, hours ?? null);
  }
  res.json(success(created, '日志提交成功'));
}

/**
 * 删除日志（仅限本人）
 * DELETE /api/logs/:id
 */
export async function deleteLog(req: Request, res: Response) {
  const userId = req.authUser!.id;
  const logId = parseInt(req.params.id, 10);
  const log = await queryOne<{ user_id: number; in_week: boolean }>(
    `SELECT user_id, (log_date >= date_trunc('week', CURRENT_DATE)::date) AS in_week
     FROM work_logs WHERE id = $1`,
    [logId]
  );
  if (!log) {
    res.status(404).json(fail('日志不存在'));
    return;
  }
  if (log.user_id !== userId) {
    res.status(403).json(fail('只能删除自己的日志'));
    return;
  }
  // 本周以前的日志永远不能删除（任何角色，含项目总监/系统管理员）
  if (!log.in_week) {
    res.status(400).json(fail('本周以前填写的日志不能删除'));
    return;
  }
  await queryOne('DELETE FROM work_logs WHERE id = $1', [logId]);
  res.json(success(null, '日志已删除'));
}

/**
 * AI 优化日志内容（支持千问/DeepSeek，可使用用户自定义提示词）
 * POST /api/logs/optimize
 */
export async function optimizeLog(req: Request, res: Response) {
  const userId = req.authUser!.id;
  const { content, provider, promptId } = req.body || {};
  if (!content?.trim()) {
    res.status(400).json(fail('日志内容不能为空'));
    return;
  }
  const aiProvider: AiProvider = provider === 'deepseek' ? 'deepseek' : 'qwen';

  // 提示词优先级：指定 promptId > 用户默认 > 系统默认
  const systemPrompt = await getEffectivePrompt(userId, 'log_optimize', promptId);
  if (!systemPrompt) {
    res.status(500).json(fail('系统提示词未配置，请联系管理员初始化系统默认提示词'));
    return;
  }

  // Key 优先级：用户自己的 > 系统配置 > .env
  const userAiConfig = await getUserAiConfig(userId);
  const result = await chat(
    aiProvider,
    [
      { role: 'system', content: systemPrompt },
      { role: 'user', content },
    ],
    { override: aiProvider === 'qwen' ? userAiConfig.qwen : userAiConfig.deepseek,
      meta: { userId, feature: 'log_optimize' } }
  );
  res.json(success({ optimizedContent: result, provider: aiProvider }, '优化完成'));
}

/**
 * 新版填报：对话式生成 + 质量检查 + 优化（多轮澄清）
 * POST /api/logs/assist
 * body: { date, projectId, todos, draft, history, provider, promptId }
 *       promptId：界面"AI 优化提示词"下拉框选中的自定义提示词，未选时用系统默认质检提示词
 * 返回: { action: 'ask' | 'done', questions, result }
 */
export async function assistLog(req: Request, res: Response) {
  const userId = req.authUser!.id;
  const { date, todos, draft, history, provider, promptId } = req.body || {};
  const aiProvider: AiProvider = provider === 'deepseek' ? 'deepseek' : 'qwen';

  const me = await queryOne<{ display_name: string }>(
    'SELECT display_name FROM users WHERE id = $1',
    [userId]
  );
  const displayName = me?.display_name || '我';

  // 用户参与的全部项目及各项目小组（供 AI 核对名称，保证与项目管理数据一致）
  const myProjects = await queryMany<{ name: string; groups: string | null }>(
    `SELECT p.name,
       (SELECT string_agg(pg.name, '、' ORDER BY pg.id) FROM project_groups pg WHERE pg.project_id = p.id) AS groups
     FROM projects p
     JOIN project_members pm ON pm.project_id = p.id AND pm.user_id = $1
     ORDER BY p.id`,
    [userId]
  );
  const projectText = myProjects.length
    ? myProjects.map((p) => `- ${p.name}${p.groups ? `（小组：${p.groups}）` : '（未分组）'}`).join('\n')
    : '（未参与任何项目）';

  // 近 7 天历史日志（优化稿优先），供 AI 参考措辞与延续性
  const recentLogs = await queryMany<{
    log_date: string;
    optimized_content: string | null;
    content: string;
  }>(
    `SELECT log_date, optimized_content, content FROM work_logs
     WHERE user_id = $1 ORDER BY log_date DESC LIMIT 7`,
    [userId]
  );
  const recentText = recentLogs.length
    ? recentLogs
        .map((l) => `- ${l.log_date}：${(l.optimized_content || l.content || '').slice(0, 500)}`)
        .join('\n')
    : '（暂无历史日志）';

  const todoText =
    (Array.isArray(todos) ? todos : [])
      .map(
        (t: any, i: number) =>
          `${i + 1}. ${t?.status === 'done' ? '[已完成]' : '[未完成]'} ${String(t?.content || '').trim()}`
      )
      .join('\n') || '（无待办，请根据用户补充生成）';

  const context = [
    `【用户信息】姓名：${displayName}；日志日期：${date || '今天'}`,
    `【参与的项目与小组】（日志中出现的项目名、小组名必须与此清单完全一致，不得使用别名、简写或自行创造）\n${projectText}`,
    `【今日待办】\n${todoText}`,
    draft ? `【用户补充】${draft}` : '',
    `【历史日志参考】\n${recentText}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  // 系统提示词：未选提示词时用系统默认质检提示词；选中自定义提示词时以所选提示词为规范基底，
  // 追加统一的"生成与质检工作协议"，保证选择任何提示词时多轮交互与结构化输出流程不变
  let systemPrompt: string | null = null;
  let useCustomPrompt = false;
  const selectedPrompt = await getSelectedLogPrompt(userId, promptId);
  if (selectedPrompt) {
    useCustomPrompt = true;
    systemPrompt = `${selectedPrompt}\n\n${ASSIST_PROTOCOL_APPENDIX}`;
  }
  if (!systemPrompt) {
    systemPrompt = await getEffectivePrompt(userId, 'log_review');
  }
  if (!systemPrompt) {
    res.status(500).json(fail('系统提示词未配置，请联系管理员初始化'));
    return;
  }

  const historyMsgs = (Array.isArray(history) ? history : [])
    .filter((h: any) => h && (h.content || h.role === 'assistant'))
    .map(
      (h: any) =>
        ({
          role: h.role === 'assistant' ? 'assistant' : 'user',
          content: String(h.content || ''),
        }) as ChatMessage
    );

  const messages: ChatMessage[] = [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: context },
    ...historyMsgs,
  ];

  const userAiConfig = await getUserAiConfig(userId);

  // SSE 流式输出：先实时推送思考过程（think），AI 完整返回后解析并推送结构化结果
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  const send = (obj: unknown) => res.write(`data: ${JSON.stringify(obj)}\n\n`);
  const SEP = '===JSON===';

  let full = '';
  let sentThink = 0; // 已推送的思考文本长度
  try {
    for await (const chunk of chatStream(aiProvider, messages, {
      temperature: 0.3,
      override: aiProvider === 'qwen' ? userAiConfig.qwen : userAiConfig.deepseek,
      meta: { userId, feature: 'log_optimize' },
    })) {
      // 模型原生思考流（reasoning_content）：直接推送给前端展示
      if (chunk.type === 'reasoning') {
        send({ type: 'think', text: chunk.text });
        continue;
      }
      full += chunk.text;
      const sepIdx = full.indexOf(SEP);
      const thinkEnd = sepIdx >= 0 ? sepIdx : full.length;
      if (thinkEnd > sentThink) {
        send({ type: 'think', text: full.slice(sentThink, thinkEnd) });
        sentThink = thinkEnd;
      }
    }
    const sepIdx = full.indexOf(SEP);
    const jsonText = sepIdx >= 0 ? full.slice(sepIdx + SEP.length) : full;
    const parsed = parseAssistResult(jsonText);
    // 程序化兜底：AI 判定完成但日志缺小组三级标题时，强制转为提问（不依赖模型自觉遵守提示词）
    // 自定义提示词的模板可能不含"### 小组名称"结构，此时跳过该兜底
    if (!useCustomPrompt && parsed.action === 'done' && parsed.result) {
      const content: string = parsed.result.content || '';
      const projectsInLog = parsed.result.projects || [];
      const hasGroupTitle = /###\s*(?:小组名称\s*[:：])/.test(content);
      if (!hasGroupTitle && projectsInLog.length > 0) {
        const candidateGroups = new Set<string>();
        for (const pn of projectsInLog) {
          const p = myProjects.find((mp) => mp.name === pn);
          if (p?.groups) p.groups.split('、').forEach((g) => g.trim() && candidateGroups.add(g.trim()));
        }
        if (candidateGroups.size > 0) {
          parsed.action = 'continue';
          parsed.questions = [
            {
              field: 'group',
              question: '日志缺少小组信息：这项工作属于哪个小组？',
              options: [...candidateGroups],
            },
          ];
          parsed.result = null;
        }
      }
    }
    send({ type: 'final', data: parsed });
  } catch (e: any) {
    send({ type: 'error', message: e?.message || 'AI 调用失败' });
  }
  send({ type: 'end' });
  res.end();
}

/**
 * 新版填报：保存前二次质检（只打分 + 给修改建议，不改写日志）
 * POST /api/logs/assist/review
 * body: { date, content, provider, promptId }
 *       promptId：界面"AI 优化提示词"下拉框选中的自定义提示词，未选时用系统默认质检提示词
 * 返回: { score, summary, suggestions }
 */
export async function reviewLog(req: Request, res: Response) {
  const userId = req.authUser!.id;
  const { date, content, provider, promptId } = req.body || {};
  if (!content || !String(content).trim()) {
    res.status(400).json(fail('日志内容为空，无法质检'));
    return;
  }

  // 质检与生成保持同一规范：选中的自定义提示词 + 质检评分协议；未选时用系统默认质检提示词
  let systemPrompt: string | null = null;
  const selectedPrompt = await getSelectedLogPrompt(userId, promptId);
  if (selectedPrompt) {
    systemPrompt = `${selectedPrompt}\n\n${REVIEW_PROTOCOL_APPENDIX}`;
  }
  if (!systemPrompt) {
    systemPrompt = await getEffectivePrompt(userId, 'log_review');
  }
  if (!systemPrompt) {
    res.status(500).json(fail('系统提示词未配置，请联系管理员初始化'));
    return;
  }

  const me = await queryOne<{ display_name: string }>(
    'SELECT display_name FROM users WHERE id = $1',
    [userId]
  );
  const displayName = me?.display_name || '我';
  const userAiConfig = await getUserAiConfig(userId);

  // 未显式指定模型时，自动选择已配置 Key 的模型（默认千问，未配置则回退 DeepSeek）
  let aiProvider: AiProvider = provider === 'deepseek' ? 'deepseek' : 'qwen';
  if (provider !== 'deepseek' && provider !== 'qwen') {
    aiProvider = userAiConfig.qwen.apiKey ? 'qwen' : 'deepseek';
  }

  const messages: ChatMessage[] = [
    { role: 'system', content: systemPrompt },
    {
      role: 'user',
      content: [
        '【任务模式：保存前二次质检】这次不要生成、也不要改写日志，只对下面这篇已确认的日志终稿做一次质量复检。',
        '按系统提示词中的规范模板与评分标准打分：先在思考中逐项计算（结构层级 X/10、投入时长 X/10、明日计划 X/10、问题风险 X/10、事项质量 X/60），score 为各项之和。',
        '重要：同一篇日志只要内容相同，无论评多少次都必须得到相同分数——检查与打分尺度与生成日志时的质检完全一致，不要因为"复检"而额外从严。',
        '然后给出具体、可执行的修改建议（完全达标则给出通过结论）。',
        '思考过程后，用一行 ===JSON=== 分隔，输出 JSON：',
        '{"score":分数,"summary":"一句话总评","suggestions":["建议1","建议2"]}',
        '要求：score 为 0~100 整数；suggestions 每条具体到条目与改法（引用原文说明改哪里、怎么改），最多 5 条，完全达标可为空数组；不要输出日志改写稿。',
        '',
        `【作者】${displayName}；【日志日期】${date || '今天'}`,
        '【日志终稿】',
        String(content),
      ].join('\n'),
    },
  ];

  try {
    const full = await chat(aiProvider, messages, {
      temperature: 0, // 复检要求确定性：同一篇日志多次评分应得到相同分数
      override: aiProvider === 'qwen' ? userAiConfig.qwen : userAiConfig.deepseek,
      meta: { userId, feature: 'log_optimize' },
    });
    const SEP = '===JSON===';
    const sepIdx = full.indexOf(SEP);
    const jsonText = sepIdx >= 0 ? full.slice(sepIdx + SEP.length) : full;
    let text = jsonText.trim();
    const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fence) text = fence[1].trim();
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start >= 0 && end > start) text = text.slice(start, end + 1);
    let score: number | null = null;
    let summary = '';
    let suggestions: string[] = [];
    try {
      const obj = JSON.parse(text);
      score = typeof obj.score === 'number' ? Math.min(100, Math.max(0, Math.round(obj.score))) : null;
      summary = String(obj.summary || '');
      suggestions = Array.isArray(obj.suggestions)
        ? obj.suggestions.map((s: unknown) => String(s)).filter(Boolean).slice(0, 5)
        : [];
    } catch {
      // 解析失败：把思考过程截取为总评，避免整次质检作废
      summary = (sepIdx >= 0 ? full.slice(0, sepIdx) : full).trim().slice(0, 300) || 'AI 返回格式异常，请参考对话区检查结果判断';
    }
    res.json(success({ score, summary, suggestions }));
  } catch (e: any) {
    // 对前端只返回中文原因，避免把英文异常与裸错误码直接暴露到界面
    if (e?.name === 'AbortError') {
      res.status(504).json(fail('AI 质检服务响应超时，请稍后重试', 504));
      return;
    }
    const raw = String(e?.message || '');
    const message = raw.includes('未配置 API Key')
      ? raw
      : /AI 接口调用失败/.test(raw)
        ? 'AI 质检服务返回异常（模型接口错误），请稍后重试'
        : 'AI 质检服务暂时不可用，请稍后重试';
    res.status(500).json(fail(message));
  }
}

/**
 * 按选中的质检建议修订日志（保存前二次质检点"返回修改"时调用）
 * 只修订选中的建议涉及的内容，其余保持原样
 * POST /api/logs/apply-suggestions
 * body: { date, content, suggestions, provider, promptId }
 *       promptId：界面"AI 优化提示词"下拉框选中的自定义提示词，未选时用默认日志优化提示词
 * 返回: { optimizedContent }
 */
export async function applySuggestions(req: Request, res: Response) {
  const userId = req.authUser!.id;
  const { date, content, suggestions, provider, promptId } = req.body || {};
  if (!content || !String(content).trim()) {
    res.status(400).json(fail('日志内容为空，无法按建议修改'));
    return;
  }
  const selected = (Array.isArray(suggestions) ? suggestions : [])
    .map((s: unknown) => String(s).trim())
    .filter(Boolean)
    .slice(0, 5);
  if (!selected.length) {
    res.status(400).json(fail('请至少选择一条修改建议'));
    return;
  }

  // 复用日志优化系统提示词（含标准日志模板与"直接输出 Markdown"的输出约定）
  // 界面选中自定义提示词时优先使用所选提示词，保证生成、质检、修订规范一致
  const systemPrompt = await getEffectivePrompt(userId, 'log_optimize', promptId ? Number(promptId) : undefined);
  if (!systemPrompt) {
    res.status(500).json(fail('系统提示词未配置，请联系管理员初始化'));
    return;
  }

  const me = await queryOne<{ display_name: string }>(
    'SELECT display_name FROM users WHERE id = $1',
    [userId]
  );
  const displayName = me?.display_name || '我';
  const aiProvider: AiProvider = provider === 'deepseek' ? 'deepseek' : 'qwen';

  const messages: ChatMessage[] = [
    { role: 'system', content: systemPrompt },
    {
      role: 'user',
      content: [
        '【任务模式：按质检建议修订日志】下面是一篇已生成的日志终稿，以及质检后用户选中的修改建议。',
        '只修订选中建议涉及的内容，建议之外的部分保持原样（标题、结构、其余事项一字不改）；不编造建议与原文之外的事实；修订后仍须符合系统提示词定义的模板结构与层级。',
        '直接输出修订后的完整日志 Markdown，不要输出解释、思考过程或对比说明。',
        '',
        `【作者】${displayName}；【日志日期】${date || '今天'}`,
        '【日志终稿】',
        String(content),
        '【选中的修改建议】',
        selected.map((s, i) => `${i + 1}. ${s}`).join('\n'),
      ].join('\n'),
    },
  ];

  const userAiConfig = await getUserAiConfig(userId);
  try {
    const result = await chat(aiProvider, messages, {
      temperature: 0.2, // 忠实修订：低温度，避免改动建议之外的内容
      override: aiProvider === 'qwen' ? userAiConfig.qwen : userAiConfig.deepseek,
    });
    const optimized = result.trim();
    if (!optimized) {
      res.status(500).json(fail('AI 未返回修改结果，请重试'));
      return;
    }
    res.json(success({ optimizedContent: optimized }, '已按选中建议修改日志'));
  } catch (e: any) {
    res.status(500).json(fail(e?.message || 'AI 调用失败'));
  }
}

/** 解析 AI 返回的 JSON（容错：剥离围栏 / 多余文字） */
function parseAssistResult(raw: string): {
  action: 'continue' | 'done';
  score: number | null;
  summary: string;
  questions: { field: string; question: string; options: string[] }[];
  result: { project?: string; content: string; hours: number | null; groups: { name: string; hours: number | null }[]; projects: string[] } | null;
} {
  let text = raw.trim();
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) text = fence[1].trim();
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start >= 0 && end > start) text = text.slice(start, end + 1);
  try {
    const obj = JSON.parse(text);
    const questions = Array.isArray(obj.questions) ? obj.questions : [];
    const result = obj.action === 'done' && obj.result ? obj.result : null;
    return {
      action: obj.action === 'done' ? 'done' : 'continue',
      score: typeof obj.score === 'number' ? Math.round(obj.score) : null,
      summary: String(obj.summary || ''),
      questions,
      result: result
        ? {
            project: typeof result.project === 'string' ? result.project : '',
            content: String(result.content || ''),
            hours: typeof result.hours === 'number' ? result.hours : null,
            groups: Array.isArray(result.groups) ? result.groups : [],
            projects: Array.isArray(result.projects) ? result.projects.map(String) : [],
          }
        : null,
    };
  } catch {
    // 解析失败：降级为最终结果，把原文当日志内容
    return {
      action: 'done',
      score: null,
      summary: 'AI 结果解析失败，已将原文作为日志内容',
      questions: [],
      result: { project: '', content: raw, hours: null, groups: [], projects: [] },
    };
  }
}

/**
 * 日志统计（工作台/报表用）
 * GET /api/logs/stats?projectId=&startDate=&endDate=
 */
export async function logStats(req: Request, res: Response) {
  const currentUserId = req.authUser!.id;
  const scope = await getDataScope(currentUserId);
  const conditions: string[] = [];
  const params: any[] = [];

  if (scope.type !== 'all') {
    if (scope.ledGroupIds && scope.ledGroupIds.length > 0) {
      params.push(scope.userIds);
      const userParamIdx = params.length;
      params.push(scope.ledGroupIds);
      conditions.push(
        `(wl.user_id = ANY($${userParamIdx}::int[]) OR wl.id IN (SELECT log_id FROM work_log_groups WHERE group_id = ANY($${params.length}::int[])))`
      );
    } else {
      params.push(scope.userIds);
      conditions.push(`wl.user_id = ANY($${params.length}::int[])`);
    }
  }
  const { projectId, startDate, endDate } = req.query;
  if (projectId) {
    params.push(parseInt(projectId as string, 10));
    conditions.push(`wl.project_id = $${params.length}`);
  }
  if (startDate) {
    params.push(startDate);
    conditions.push(`wl.log_date >= $${params.length}`);
  }
  if (endDate) {
    params.push(endDate);
    conditions.push(`wl.log_date <= $${params.length}`);
  }
  const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

  const total = await queryOne<{ cnt: number }>(
    `SELECT COUNT(*)::int AS cnt FROM work_logs wl ${whereClause}`,
    params
  );
  const today = await queryOne<{ cnt: number }>(
    `SELECT COUNT(*)::int AS cnt FROM work_logs wl ${whereClause ? whereClause + ' AND' : 'WHERE'} wl.log_date = CURRENT_DATE`,
    params
  );
  const byProject = await queryMany(
    `SELECT p.id, p.name, COUNT(wl.id)::int AS cnt
     FROM projects p
     JOIN work_logs wl ON wl.project_id = p.id
     ${whereClause ? 'AND ' + conditions.join(' AND ') : ''}
     GROUP BY p.id, p.name ORDER BY cnt DESC`,
    params
  );
  const activeUsers = await queryOne<{ cnt: number }>(
    `SELECT COUNT(DISTINCT wl.user_id)::int AS cnt FROM work_logs wl ${whereClause}`,
    params
  );

  // 平均质检分（忽略未评分的空值，四舍五入取整）
  const avgScore = await queryOne<{ avg: number | null }>(
    `SELECT ROUND(AVG(wl.ai_score))::int AS avg FROM work_logs wl ${whereClause}`,
    params
  );

  // 近 7 日填写趋势（按数据权限范围）
  const trendWhere = whereClause
    ? `${whereClause} AND wl.log_date >= CURRENT_DATE - INTERVAL '6 days'`
    : `WHERE wl.log_date >= CURRENT_DATE - INTERVAL '6 days'`;
  const trend7d = await queryMany(
    `SELECT wl.log_date::text AS date, COUNT(*)::int AS cnt
     FROM work_logs wl ${trendWhere}
     GROUP BY wl.log_date ORDER BY wl.log_date`,
    params
  );

  // 本人本周填写进度（行动导向，不随数据权限范围变化——管理者自己也要填日志）
  const weekFilled = await queryOne<{ cnt: number }>(
    `SELECT COUNT(DISTINCT wl.log_date)::int AS cnt FROM work_logs wl
     WHERE wl.user_id = $1 AND wl.log_date >= date_trunc('week', CURRENT_DATE)::date AND wl.log_date <= CURRENT_DATE`,
    [currentUserId]
  );

  // 本人今日得分（个人视图）
  const todayScore = await queryOne<{ score: number | null }>(
    `SELECT wl.ai_score AS score FROM work_logs wl
     WHERE wl.user_id = $1 AND wl.log_date = CURRENT_DATE ORDER BY wl.id DESC LIMIT 1`,
    [currentUserId]
  );

  // 今日已填人数（团队视图）
  const todayUsers = await queryOne<{ cnt: number }>(
    `SELECT COUNT(DISTINCT wl.user_id)::int AS cnt FROM work_logs wl ${whereClause ? whereClause + ' AND' : 'WHERE'} wl.log_date = CURRENT_DATE`,
    params
  );

  res.json(
    success({
      // 视图类型：管理员/项目经理/小组长看团队，普通成员看个人
      scopeType: scope.type === 'self' ? 'self' : 'team',
      total: total?.cnt || 0,
      today: today?.cnt || 0,
      activeUsers: activeUsers?.cnt || 0,
      avgScore: avgScore?.avg ?? null,
      todayScore: todayScore?.score ?? null,
      todayUsers: todayUsers?.cnt || 0,
      weekProgress: {
        filled: weekFilled?.cnt || 0,
        total: weekdayFillTarget(),
      },
      trend7d,
      byProject,
    })
  );
}

/** 本周应填日志的目标天数（周一到今天/周五之间的工作日数，周末记为 5） */
function weekdayFillTarget(): number {
  const now = new Date();
  const day = now.getDay(); // 0=周日 6=周六
  const monday = new Date(now);
  monday.setDate(now.getDate() + (day === 0 ? -6 : 1 - day));
  monday.setHours(0, 0, 0, 0);
  const friday = new Date(monday);
  friday.setDate(monday.getDate() + 4);
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const end = today < friday ? today : friday;
  let total = 0;
  const cur = new Date(monday);
  while (cur <= end) {
    const d = cur.getDay();
    if (d !== 0 && d !== 6) total++;
    cur.setDate(cur.getDate() + 1);
  }
  return Math.max(total, 1);
}
