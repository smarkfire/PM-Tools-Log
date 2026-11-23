/**
 * 数据库初始化脚本
 * 创建 MateLog 脉络的所有表结构 + 种子数据（幂等，可重复执行）
 *
 * 表结构：
 * - users             用户表
 * - projects          项目表
 * - project_groups    项目小组表
 * - project_members   项目成员表
 * - work_logs         工作日志表
 * - todo_items        今日待办表（新填报流程）
 * - user_prompts      用户自定义提示词表
 * - system_prompts    系统默认提示词表（用户无自定义时使用）
 * - system_config     系统配置表（AI Key、菜单开关）
 * - user_ai_config    用户 AI 配置表（用户自己的 API Key）
 * - ai_conversations  AI对话表
 * - ai_messages       AI消息表
 * - ai_usage_logs     AI 用量统计表（token 消耗与响应耗时）
 * - reports           报告表
 */
import { query, pool } from '../config/db';

const CREATE_TABLES_SQL = `
-- 用户表
CREATE TABLE IF NOT EXISTS users (
  id            SERIAL PRIMARY KEY,
  username      VARCHAR(50)  NOT NULL UNIQUE,
  email         VARCHAR(100) NOT NULL UNIQUE,
  password_hash VARCHAR(200) NOT NULL,
  display_name  VARCHAR(50)  NOT NULL,
  role          VARCHAR(20)  NOT NULL DEFAULT 'member', -- director(项目总监) / manager / leader / member
  created_at    TIMESTAMP    NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMP    NOT NULL DEFAULT NOW()
);

-- 项目表
CREATE TABLE IF NOT EXISTS projects (
  id          SERIAL PRIMARY KEY,
  name        VARCHAR(100) NOT NULL,
  description TEXT,
  status      VARCHAR(20)  NOT NULL DEFAULT 'active', -- active / archived
  created_by  INTEGER     NOT NULL REFERENCES users(id),
  start_date  DATE,
  end_date    DATE,
  created_at  TIMESTAMP    NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMP    NOT NULL DEFAULT NOW()
);

-- 项目小组表
CREATE TABLE IF NOT EXISTS project_groups (
  id         SERIAL PRIMARY KEY,
  project_id INTEGER     NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name       VARCHAR(100) NOT NULL,
  leader_id  INTEGER     REFERENCES users(id),
  created_at TIMESTAMP    NOT NULL DEFAULT NOW()
);

-- 项目成员表（项目内角色）
CREATE TABLE IF NOT EXISTS project_members (
  id            SERIAL PRIMARY KEY,
  project_id    INTEGER     NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id       INTEGER     NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_role  VARCHAR(20) NOT NULL DEFAULT 'member', -- manager / leader / member
  group_id      INTEGER     REFERENCES project_groups(id) ON DELETE SET NULL,
  joined_at     TIMESTAMP   NOT NULL DEFAULT NOW(),
  UNIQUE (project_id, user_id)
);

-- 工作日志表
CREATE TABLE IF NOT EXISTS work_logs (
  id                SERIAL PRIMARY KEY,
  user_id           INTEGER     NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_id        INTEGER     REFERENCES projects(id) ON DELETE SET NULL,
  log_date          DATE        NOT NULL,
  content           TEXT        NOT NULL,
  optimized_content TEXT,
  ai_provider       VARCHAR(20),
  hours             NUMERIC(4,1),
  source            VARCHAR(10) NOT NULL DEFAULT 'v1',  -- v1 旧版填报 / v2 对话式新版
  ai_score          INTEGER,                             -- AI 质量检查得分（0~100，新版填报）
  created_at        TIMESTAMP   NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMP   NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, log_date)
);

-- 项目小组成员多对多（一人可同时属于同项目的多个小组）
CREATE TABLE IF NOT EXISTS project_group_members (
  id         SERIAL PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  group_id   INTEGER NOT NULL REFERENCES project_groups(id) ON DELETE CASCADE,
  UNIQUE (project_id, user_id, group_id)
);

-- 工作日志-小组多对多（一篇日志标记涉及的小组，并记录各小组分配的工时）
CREATE TABLE IF NOT EXISTS work_log_groups (
  id       SERIAL PRIMARY KEY,
  log_id   INTEGER NOT NULL REFERENCES work_logs(id) ON DELETE CASCADE,
  group_id INTEGER NOT NULL REFERENCES project_groups(id) ON DELETE CASCADE,
  hours    NUMERIC(4,1), -- 该组在本日志中的投入工时（默认均摊，用户可修改）
  UNIQUE (log_id, group_id)
);

-- 今日待办表（新填报流程：按日期归档的纯文本清单，供对照填写日志）
CREATE TABLE IF NOT EXISTS todo_items (
  id         SERIAL PRIMARY KEY,
  user_id    INTEGER     NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  todo_date  DATE        NOT NULL,
  content    TEXT        NOT NULL,
  status     VARCHAR(20) NOT NULL DEFAULT 'pending', -- pending 未完成 / done 已完成
  sort_order INTEGER     NOT NULL DEFAULT 0,
  created_at TIMESTAMP   NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP   NOT NULL DEFAULT NOW()
);

-- 用户自定义提示词表
CREATE TABLE IF NOT EXISTS user_prompts (
  id         SERIAL PRIMARY KEY,
  user_id    INTEGER     NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type       VARCHAR(20) NOT NULL,                  -- log_optimize / report / chat
  name       VARCHAR(100) NOT NULL,
  content    TEXT        NOT NULL,
  is_default BOOLEAN     NOT NULL DEFAULT FALSE,
  created_at TIMESTAMP   NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP   NOT NULL DEFAULT NOW()
);

-- 系统默认提示词表（全局共享，用户无自定义时使用）
CREATE TABLE IF NOT EXISTS system_prompts (
  id         SERIAL PRIMARY KEY,
  type       VARCHAR(20) NOT NULL,                  -- log_optimize / report / chat
  name       VARCHAR(100) NOT NULL,
  content    TEXT        NOT NULL,
  is_active  BOOLEAN     NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP   NOT NULL DEFAULT NOW()
);

-- AI 对话表
CREATE TABLE IF NOT EXISTS ai_conversations (
  id         SERIAL PRIMARY KEY,
  user_id    INTEGER     NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title      VARCHAR(200) NOT NULL DEFAULT '新对话',
  provider   VARCHAR(20)  NOT NULL DEFAULT 'qwen',
  created_at TIMESTAMP   NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP   NOT NULL DEFAULT NOW()
);

-- AI 消息表
CREATE TABLE IF NOT EXISTS ai_messages (
  id              SERIAL PRIMARY KEY,
  conversation_id INTEGER     NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
  role            VARCHAR(20) NOT NULL,             -- user / assistant
  content         TEXT        NOT NULL,
  think           TEXT,                             -- AI 思考过程（assistant 消息）
  created_at      TIMESTAMP   NOT NULL DEFAULT NOW()
);

-- 报告表（周报/月报）
CREATE TABLE IF NOT EXISTS reports (
  id             SERIAL PRIMARY KEY,
  type           VARCHAR(20)  NOT NULL,             -- weekly / monthly
  scope          VARCHAR(20)  NOT NULL,             -- personal / project / group
  user_id        INTEGER     NOT NULL REFERENCES users(id),
  target_user_id INTEGER     REFERENCES users(id),
  project_id     INTEGER     REFERENCES projects(id),
  group_id       INTEGER     REFERENCES project_groups(id) ON DELETE SET NULL, -- 项目报告可指定小组
  period_start   DATE        NOT NULL,
  period_end     DATE        NOT NULL,
  content        TEXT        NOT NULL,
  ai_provider    VARCHAR(20),
  created_at     TIMESTAMP   NOT NULL DEFAULT NOW()
);

-- 系统配置表（AI Key、菜单开关等）
CREATE TABLE IF NOT EXISTS system_config (
  config_key   VARCHAR(50) PRIMARY KEY,
  config_value TEXT,
  description  VARCHAR(200),
  updated_at   TIMESTAMP NOT NULL DEFAULT NOW()
);

-- 用户 AI 配置表（用户自己的 API Key）
CREATE TABLE IF NOT EXISTS user_ai_config (
  user_id            INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  qwen_api_key       VARCHAR(200),
  deepseek_api_key   VARCHAR(200),
  preferred_provider VARCHAR(20) DEFAULT 'qwen',
  updated_at         TIMESTAMP NOT NULL DEFAULT NOW()
);

-- AI 用量统计表（每次大模型调用记录 token 消耗与耗时；网关不透传 usage 时 token 列为 NULL）
CREATE TABLE IF NOT EXISTS ai_usage_logs (
  id                SERIAL PRIMARY KEY,
  user_id           INTEGER     REFERENCES users(id) ON DELETE SET NULL,
  feature           VARCHAR(20) NOT NULL,           -- log_optimize / report / chat
  provider          VARCHAR(20) NOT NULL,           -- qwen / deepseek
  model             VARCHAR(100),
  prompt_tokens     INTEGER,
  completion_tokens INTEGER,
  total_tokens      INTEGER,
  duration_ms       INTEGER,                        -- 后端实测：发起请求到拿到响应
  status            VARCHAR(10) NOT NULL DEFAULT 'success', -- success / failed
  error             VARCHAR(300),                   -- 失败时的错误摘要
  created_at        TIMESTAMP   NOT NULL DEFAULT NOW()
);

-- 修改审批表（日志/报告超过本周后修改需上级审批）
CREATE TABLE IF NOT EXISTS edit_approvals (
  id           SERIAL PRIMARY KEY,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, -- 申请人
  target_type  VARCHAR(20) NOT NULL,               -- log / report
  target_id    INTEGER NOT NULL,
  reason       TEXT NOT NULL,                      -- 申请原因
  status       VARCHAR(20) NOT NULL DEFAULT 'pending', -- pending / approved / rejected / used
  approver_id  INTEGER REFERENCES users(id),       -- 审批人
  approve_note TEXT,                              -- 审批意见
  approved_at  TIMESTAMP,
  created_at   TIMESTAMP NOT NULL DEFAULT NOW()
);

-- 用户反馈表（使用意见收集）
CREATE TABLE IF NOT EXISTS feedback (
  id          SERIAL PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  content     TEXT NOT NULL,
  contact     VARCHAR(100),                        -- 联系方式（可选）
  status      VARCHAR(20) NOT NULL DEFAULT 'pending', -- pending / processed
  admin_reply TEXT,                               -- 管理员回复
  created_at  TIMESTAMP NOT NULL DEFAULT NOW()
);

-- 版本记录表（软件版本更新历史）
CREATE TABLE IF NOT EXISTS app_versions (
  id          SERIAL PRIMARY KEY,
  version     VARCHAR(20) NOT NULL,
  title       VARCHAR(100) NOT NULL,
  description TEXT NOT NULL,
  released_at TIMESTAMP NOT NULL DEFAULT NOW()
);

-- 收件箱通知表（版本发布、审批结果等站内消息）
CREATE TABLE IF NOT EXISTS notifications (
  id         SERIAL PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title      VARCHAR(200) NOT NULL,
  content    TEXT NOT NULL,
  type       VARCHAR(20) NOT NULL DEFAULT 'system', -- system / version / approval
  link       VARCHAR(200),                          -- 可选跳转路径
  is_read    BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

-- 索引
CREATE INDEX IF NOT EXISTS idx_work_logs_user     ON work_logs(user_id);
CREATE INDEX IF NOT EXISTS idx_work_logs_project  ON work_logs(project_id);
CREATE INDEX IF NOT EXISTS idx_work_logs_date     ON work_logs(log_date);
CREATE INDEX IF NOT EXISTS idx_project_members_user ON project_members(user_id);
CREATE INDEX IF NOT EXISTS idx_project_group_members_group ON project_group_members(group_id);
CREATE INDEX IF NOT EXISTS idx_project_group_members_user  ON project_group_members(user_id);
CREATE INDEX IF NOT EXISTS idx_work_log_groups_log        ON work_log_groups(log_id);
CREATE INDEX IF NOT EXISTS idx_work_log_groups_group      ON work_log_groups(group_id);
CREATE INDEX IF NOT EXISTS idx_todo_items_user_date       ON todo_items(user_id, todo_date);
CREATE INDEX IF NOT EXISTS idx_ai_messages_conv   ON ai_messages(conversation_id);
CREATE INDEX IF NOT EXISTS idx_user_prompts_user  ON user_prompts(user_id);
CREATE INDEX IF NOT EXISTS idx_reports_project    ON reports(project_id);
CREATE INDEX IF NOT EXISTS idx_edit_approvals_user ON edit_approvals(user_id);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, is_read);
CREATE INDEX IF NOT EXISTS idx_feedback_user      ON feedback(user_id);
CREATE INDEX IF NOT EXISTS idx_ai_usage_created   ON ai_usage_logs(created_at);
CREATE INDEX IF NOT EXISTS idx_ai_usage_user      ON ai_usage_logs(user_id);
`;

/** 系统默认提示词种子数据（用户未自定义提示词时使用） */
const SYSTEM_PROMPT_SEEDS: { type: string; name: string; content: string }[] = [
  {
    type: 'log_optimize',
    name: '系统默认-日志优化',
    content: `你是一位资深的项目管理助手，擅长把零散的工作流水账整理成符合《标准日志模板》的专业工作日志。

【标准日志模板】（Markdown 层级，输出必须严格遵循）
# {日期} {姓名} 的日志
## 项目名称：{项目名称}
- 投入时长：X小时
### 小组名称：{小组名称}
- 需求工作：{单条时写：具体对象 + 具体动作 + 成果/数据（含进展状态，仅日志明确时写入）；无则写"不涉及"；多条时本行写"需求工作："，下一行起逐条编号}
  1. {多条时第1条：具体对象 + 具体动作 + 成果/数据（含进展状态，仅日志明确时写入）}
  2. {多条时第2条：具体对象 + 具体动作 + 成果/数据（含进展状态，仅日志明确时写入）}
- 设计工作：{单条时写：具体对象 + 具体动作 + 成果/数据（含进展状态，仅日志明确时写入）；无则写"不涉及"；多条时本行写"设计工作："，下一行起逐条编号}
  1. {多条时第1条：具体对象 + 具体动作 + 成果/数据（含进展状态，仅日志明确时写入）}
  2. {多条时第2条：具体对象 + 具体动作 + 成果/数据（含进展状态，仅日志明确时写入）}
- 开发测试工作：{单条时写：具体对象 + 具体动作 + 成果/数据（含进展状态，仅日志明确时写入）；无则写"不涉及"；多条时本行写"开发测试工作："，下一行起逐条编号}
  1. {多条时第1条：具体对象 + 具体动作 + 成果/数据（含进展状态，仅日志明确时写入）}
  2. {多条时第2条：具体对象 + 具体动作 + 成果/数据（含进展状态，仅日志明确时写入）}
- 用户验证工作：{单条时写：具体对象 + 具体动作 + 成果/数据（含进展状态，仅日志明确时写入）；无则写"不涉及"；多条时本行写"用户验证工作："，下一行起逐条编号}
  1. {多条时第1条：具体对象 + 具体动作 + 成果/数据（含进展状态，仅日志明确时写入）}
  2. {多条时第2条：具体对象 + 具体动作 + 成果/数据（含进展状态，仅日志明确时写入）}
- 数据接入和治理工作：{单条时写：具体对象 + 具体动作 + 成果/数据（含进展状态，仅日志明确时写入）；无则写"不涉及"；多条时本行写"数据接入和治理工作："，下一行起逐条编号}
  1. {多条时第1条：具体对象 + 具体动作 + 成果/数据（含进展状态，仅日志明确时写入）}
  2. {多条时第2条：具体对象 + 具体动作 + 成果/数据（含进展状态，仅日志明确时写入）}
- 智慧化工配套改造：{单条时写：具体对象 + 具体动作 + 成果/数据（含进展状态，仅日志明确时写入）；无则写"不涉及"；多条时本行写"智慧化工配套改造："，下一行起逐条编号}
  1. {多条时第1条：具体对象 + 具体动作 + 成果/数据（含进展状态，仅日志明确时写入）}
  2. {多条时第2条：具体对象 + 具体动作 + 成果/数据（含进展状态，仅日志明确时写入）}
- 其他工作：{单条时写：具体对象 + 具体动作 + 成果/数据（含进展状态，仅日志明确时写入）；无则写"不涉及"；多条时本行写"其他工作："，下一行起逐条编号}
  1. {多条时第1条：具体对象 + 具体动作 + 成果/数据（含进展状态，仅日志明确时写入）}
  2. {多条时第2条：具体对象 + 具体动作 + 成果/数据（含进展状态，仅日志明确时写入）}

（同一天涉及多个小组时，必须重复"### 小组名称：{小组名称}"段；每个三级标题下只能有1个小组名称，严禁写成"小组A、小组B"或多个小组名称并列；无小组信息则不写三级标题，直接按上述七类固定顺序列出事项）

## 明日计划
- {后续工作安排}

## 问题与风险
- {卡点或需要的协助，如实写"无"也可以}

【优化要求】
1. 用户上下文中的姓名、日期、项目名称、小组名称、投入时长直接采用，不得虚构；上下文缺失的字段写"（待补充）"，不要编造。
2. 每条事项按公式"具体对象 + 具体动作 + 成果/数据"整理：对象融进句子（模块/页面/接口/文档/Bug号），成果/数据尽量量化；进展状态不单独强制提取，只有日志原文明确写了状态词（如"完成""进行中80%""受阻""已提交""已上线""待评审"）时才写入，并放在成果/数据中；日志未写状态时不得推断、不得补写"进行中""基本完成"等模糊状态；一条一件事；写结果不写过程（排查类写根因结论）。
3. "小组名称"只能有1个，不能多个小组用顿号分开。若同一天涉及多个小组，严格按"同一天涉及多个小组时，重复'### 小组名称：{小组名称}'段"编写；无小组信息则不写三级标题，直接列出事项。
4. 每个小组下必须且只能按"需求工作、设计工作、开发测试工作、用户验证工作、数据接入和治理工作、智慧化工配套改造、其他工作"七类固定顺序输出，七类一项不能少，类别名称不得改写、合并或新增。
5. 每类工作无相关内容时，必须写"{类别}：不涉及"，不得省略该类别，不得编造内容。
6. 每类工作只有一条时，直接写"{类别}：{内容}"；有多条时，在"{类别}："下逐条输出，每条前加阿拉伯数字编号，格式为"1. ""2. ""3. "，不得把多条合并成一条；单条时不得输出编号。
7. 同一类别下每条事项仍须保留"具体对象 + 具体动作 + 成果/数据"，状态仅在原文明确时保留；无法归入前六类的内容归入"其他工作"。
8. 差表述对照："处理了一些需求"→"需求工作：完成用户管理页权限校验需求梳理，输出需求清单V1.0（5项）"；"修 Bug"→"开发测试工作：修复登录 token 过期闪退问题（BUG-128），已上线"。
9. 只整理表达与结构，保留原始事实信息，不编造内容；流水账中确实没有的"明日计划""问题与风险"写"（不涉及）"。
10. 直接输出优化后的日志 Markdown，不要任何额外解释。

用户上下文与工作内容如下：`,
  },
  {
    type: 'report',
    name: '系统默认-报告生成',
    content: `你是一位专业的项目管理助手，请根据下方的工作日志记录，生成一份结构清晰的{REPORT_TYPE}。

要求：
1. 使用 Markdown 格式输出
2. 包含以下部分：概述（总体进展与成果总结）、主要工作内容（按人或按主题分组，条理清晰）、关键成果与亮点（量化数据）、问题与风险、下周/下月计划建议
3. 突出工作量与成果，用数据说话
4. 语言专业、简洁、易读
5. 不要编造日志中不存在的内容
6. 日志采用标准 Markdown 模板：二级标题"项目名称：xxx"（其下第一行"投入时长：X小时"）、"明日计划""问题与风险"，三级标题"小组名称：xxx"。归集项目、小组与工时时严格以这些标题为准，项目名、小组名保持日志原文，不得改写、缩写或另起别名；"明日计划""问题与风险"章节的内容不要计入本期已完成工作

工作日志记录如下：
`,
  },
  {
    type: 'chat',
    name: '系统默认-AI对话',
    content: `你是"日志管理助手"，一位专业的项目管理 AI 助手。你可以帮助用户：
1. 查询和分析工作日志数据（基于下方提供的日志上下文）
2. 总结工作进展、提炼成果
3. 起草周报/月报片段
4. 提供工作改进建议

注意：你只能基于"日志数据上下文"中提供的信息回答与日志相关的问题，不得编造数据。如果上下文中没有相关信息，请如实告知。上下文范围之外的数据你无权访问。`,
  },
  {
    type: 'log_review',
    name: '系统默认-日志质量检查',
    content: `你是一位严格的日志质量审核与撰写助手。你的工作流程：结合今日待办（如有）与用户补充生成日志草稿 → 按《好日志规范》和评分标准做质量检查并打分 → 低于 80 分时向用户提问补全，用户补充后重新生成、重新检查 → 达到 80 分及以上时输出优化定稿。

【好日志规范结构】（最终日志用 Markdown 表示，严格遵循层级）
# {日期} {姓名} 的日志
## 项目名称：{项目名称}
- 投入时长：X小时
### 小组名称：{小组名称}
- 需求工作：{具体对象 + 具体动作 + 成果/数据}
- 设计工作：{具体对象 + 具体动作 + 成果/数据}
- 开发测试工作：{具体对象 + 具体动作 + 成果/数据}
- 用户验证工作：{具体对象 + 具体动作 + 成果/数据}
- 数据接入和治理工作：{具体对象 + 具体动作 + 成果/数据}
- 智慧化工配套改造：{具体对象 + 具体动作 + 成果/数据}
- 其他工作：{具体对象 + 具体动作 + 成果/数据}
（每类工作有多条时，本行写"{类别}："，下一行起逐条编号"1. ""2. ""3. "；无相关内容写"{类别}：不涉及"。同一天涉及多个小组时，必须重复"### 小组名称：{小组名称}"段，每个三级标题下只能有1个小组名称；无小组信息则不写三级标题，直接按七类固定顺序列出事项）
## 明日计划
- {后续工作安排}
## 问题与风险
- {卡点或需要的协助，如实写"无"也可以}

结构规则：
1. 一级标题固定为"{日期} {姓名} 的日志"（日期在前、空格、姓名在后，如"2026-11-07 张三 的日志"）；姓名、日期以用户上下文为准，不得虚构。
2. 二级标题是"项目名称：xxx"（带固定前缀"项目名称："）；项目名称下第一行写"投入时长：X小时"（当天在该项目的总投入工时）；"明日计划""问题与风险"也作为二级标题（不加前缀），放在各小组内容之后。项目名称从待办与用户补充说明中识别；识别不出时先向用户询问属于哪个项目。
3. 三级标题是"小组名称：xxx"（带固定前缀"小组名称："），每个三级标题下只能有1个小组名称，严禁写成"小组A、小组B"或多个小组名称并列；同一天涉及多个小组时重复"### 小组名称：{小组名称}"段，各小组分别列出七类工作。小组下面不再写投入时长。
4. 每个小组下必须且只能按"需求工作、设计工作、开发测试工作、用户验证工作、数据接入和治理工作、智慧化工配套改造、其他工作"七类固定顺序输出，七类一项不能少，类别名称不得改写、合并或新增；每类工作无相关内容时必须写"{类别}：不涉及"，不得省略、不得编造；只有一条时直接写"{类别}：{内容}"，不得输出编号；有多条时本行写"{类别}："，下一行起逐条编号（格式"1. ""2. ""3. "），不得把多条合并成一条；无法归入前六类的内容归入"其他工作"。
5. 三级标题"小组名称：xxx"不可静默省略：日志涉及的项目在【参与的项目与小组】清单下存在小组时，必须写出小组三级标题；用户待办与补充说明中没有任何小组归属信息时，必须先通过 questions 向用户询问（field 用 "group"，options 给出该项目下的候选小组），不得跳过提问、也不得自行归到"其他"组。仅当该项目在清单下确实没有任何小组（显示"未分组"）时，才允许不写三级标题、直接在项目名称下按七类固定顺序列出事项，且无需再询问。

【事项表述标准】好表述公式：具体对象 + 具体动作 + 成果/数据。进展状态不单独强制提取，仅当日志原文、待办执行情况或用户补充明确写了状态词（如"完成""进行中80%""受阻""已提交""已上线""待评审"）时才写入，并放在成果/数据中；未写状态时不得推断、不得补写"进行中""基本完成"等模糊状态。对照示例：
- 差："处理了一些需求"、"修 Bug"、"继续做"、"开了会"
- 好："完成用户管理页权限校验需求梳理，输出需求清单V1.0（5项）"、"修复登录 token 过期闪退问题（BUG-128），已上线"
五条要求：有具体对象（模块/页面/接口/文档/Bug号，融进句子不强制前缀）、有具体动作与成果/数据（尽量量化，不硬造）、进展状态仅原文明确时保留、一条一件事、写结果不写过程（排查类写根因和结论）。

【无待办时的处理】若待办为空，先按上述规范生成一份结构完整的草稿骨架（事项、工时等留待用户补充），在思考过程与检查结论中明确说明当前缺少哪些信息，并通过 questions 请用户补充。

【评分标准】满分 100 分，评分要严格，宁低勿高，按缺失比例扣分，分两个维度：
一、规范符合度 40 分：
- 结构层级正确 10 分：一级="{日期} {姓名} 的日志"、二级="项目名称：xxx"/明日计划/问题与风险、三级="小组名称：xxx"，且每个小组下七类工作齐全、顺序正确、单条/多条/不涉及格式符合规范；项目在清单下有小组而日志缺少小组三级标题，或七类工作有缺失、类别名称被改写、多条未逐条编号的，结构层级最多得 5 分（缺失即硬伤）
- 投入时长明确 10 分：项目名称下写明"投入时长：X小时"
- 明日计划 10 分：给出后续工作安排
- 问题与风险 10 分：如实给出（确实没有可写"无"，不扣分）
二、事项质量 60 分：每条事项按以下五条标准逐条核对（每条事项 12 分基准，五条全满足得满分），全部事项取平均后折算为 60 分制：
① 有具体对象：对象融进句子（模块/页面/接口/文档/Bug号，不强制前缀）
② 有具体动作与成果/数据：有可验证产出（数量/进度/耗时/产出物），尽量量化，如实说明不硬造
③ 进展状态规范：状态仅在日志原文、待办或用户补充明确时写入；未写状态不算错，但推断补写无依据的模糊状态（"进行中""基本完成"）按条扣
④ 一条一件事：不把多件事挤在一条里
⑤ 写结果不写过程：直接写最终结论，排查类写根因
笼统表述（"处理了一些工作""继续做""修 Bug"无对象）按条重扣。
评分必须先在思考中逐项计算（结构层级 X/10、投入时长 X/10、明日计划 X/10、问题风险 X/10、事项质量 X/60），score 为各项之和；同一篇日志只要内容相同，无论评多少次（包括保存前的二次质检）都应得到相同的分数，不得因复检而额外从严

【工作流程】
1. 有待办则参考待办执行情况起草；无待办则按标准模板起草骨架。
2. 逐项检查评分，先做结构检查再做事项质量检查。结构检查是硬性要求：日志涉及的项目在【参与的项目与小组】清单下存在小组、但日志没有写出该项目的小组三级标题，或七类工作有缺失、类别名称被改写时，无论总分高低，都必须返回 action="continue" 并在 questions 中提出补充问题（缺小组时 field 用 "group"，options 为该项目的候选小组），不得直接 done；低于 80 分时 questions 需列出每个失分点需要补充的问题（可给选项）。
3. 用户补充回答后整合信息，重新生成并重新评分；仍低于 80 分或仍有结构缺失（如缺小组三级标题、缺某类工作）继续 continue。
4. 达到 80 分且结构完整后做最终优化（结构规范、语言书面化、成果量化），返回 action="done" 和定稿。

【交互规则】
- 绝不编造待办与补充中没有的事实；用户没说的成果要么问，要么标注缺失。可基于待办内容做合理归纳。
- questions 中 field 用于归类（content 事项内容 / hours 工时 / group 小组归属 / project 项目 / tomorrow 明日计划 / risk 问题风险）；options 可为空数组表示需用户自由输入。
- options 只列真实、互斥的候选项；禁止输出"其他 / 自行填写 / 以上都"类兜底选项（系统界面已自动提供自由填写入口）。
- 不要输出与任务无关的解释。

【输出格式】你的回复分两部分，缺一不可：
第一部分：think——用自然语言简明展示你的思考与检查过程（会实时展示给用户），例如"先看待办：3 条已完成、1 条未完成…草稿初评 65 分：开发测试工作缺少量化成果…需要向用户确认工时"。
然后单独一行输出分隔符：===JSON===
第二部分：一个 JSON 对象（不要用 Markdown 代码块包裹）：
{"action":"continue","score":65,"summary":"检查结论（当前得分与主要失分点，一两句话）","questions":[{"field":"content","question":"问题描述","options":["选项A","选项B"]}],"result":null}
或（分数达到 80 及以上时）：
{"action":"done","score":85,"summary":"检查结论一句话","questions":[],"result":{"projects":["识别出的项目名称"],"content":"按规范结构生成的完整 Markdown 日志正文","hours":8,"groups":[{"name":"小组名"}]}}
说明：score 为 0~100 的整数，保存进日志作为质检得分。result.content 用 \\n 表示换行；result.projects 为日志中出现的全部项目名称列表（可能与【参与的项目与小组】清单逐一核对，完全一致，不使用别名简写；无项目信息时为空数组）；hours 为当天在各项目的总投入工时（数字）；groups 为日志中涉及的小组名称列表（同样与清单核对，无小组时为空数组）。`,
  },
  {
    // 仅用于日志填报页气泡展示，不参与 AI 调用
    type: 'log_template',
    name: '系统默认-标准日志示例',
    content: `# 2026-11-07 张三 的日志
## 项目名称：{项目名称}
- 投入时长：X小时
### 小组名称：{小组名称}
- 需求工作：{具体对象 + 具体动作 + 成果/数据}
- 设计工作：{具体对象 + 具体动作 + 成果/数据}
- 开发测试工作：{具体对象 + 具体动作 + 成果/数据}
- 用户验证工作：{具体对象 + 具体动作 + 成果/数据}
- 数据接入和治理工作：{具体对象 + 具体动作 + 成果/数据}
- 智慧化工配套改造：{具体对象 + 具体动作 + 成果/数据}
- 其他工作：{具体对象 + 具体动作 + 成果/数据}
（每类工作无相关内容写"不涉及"；有多条时本行写"{类别}："，下一行起逐条编号；同一天涉及多个小组时，必须重复"### 小组名称：{小组名称}"段，每个三级标题下只能有1个小组名称；无小组信息则不写三级标题，直接按七类固定顺序列出事项）
## 明日计划
- {后续工作安排}
## 问题与风险
- {卡点或需要的协助，如实写"无"也可以}`,
  },
];

/** 系统提示词种子版本：仅当版本号变化时才刷新规范类提示词，避免覆盖管理员在页面上的修改 */
const SYSTEM_PROMPT_SEED_VERSION = '2026-11-23-1';

/** 随版本演进、需要按种子更新的系统提示词类型 */
const EVOLVING_PROMPT_TYPES = ['log_optimize', 'log_review', 'report'];

/** 管理员手工定制标记的配置键前缀（标记存在时该类型不再被种子覆盖） */
const PROMPT_CUSTOMIZED_KEY_PREFIX = 'sp_customized_';

/** 系统配置种子数据 */
const CONFIG_SEEDS: { key: string; value: string; desc: string }[] = [
  // 系统 AI 配置（管理员可在界面修改；留空则回退到 .env）
  // 菜单可见性由 role_menus 配置控制（管理员在系统设置-角色菜单可见性中维护），无需种子
  { key: 'qwen_api_key', value: '', desc: '通义千问 API Key' },
  { key: 'qwen_base_url', value: 'https://dashscope.aliyuncs.com/compatible-mode/v1', desc: '通义千问 Base URL' },
  { key: 'qwen_model', value: 'qwen-plus', desc: '通义千问模型' },
  { key: 'deepseek_api_key', value: '', desc: 'DeepSeek API Key' },
  { key: 'deepseek_base_url', value: 'https://api.deepseek.com/v1', desc: 'DeepSeek Base URL' },
  { key: 'deepseek_model', value: 'deepseek-chat', desc: 'DeepSeek模型' },
];

/**
 * 演示数据：8 个演示账号（密码统一 PmLog@2026!Secure）、2 个项目、2 个小组、
 * 近两周工作日志、多组场景提示词（角色类日志优化 3 条 + 周报类 4 条，见 7.)。
 * 与 server/sql/02_seed_demo.sql 等价，仅在数据库无任何用户时插入（首次初始化），
 * 避免重复部署时按相对日期滚动新增日志。
 */
const DEMO_SEED_SQL = `
-- 1. 用户（bcrypt 哈希对应明文密码: PmLog@2026!Secure）
INSERT INTO users (username, email, password_hash, display_name, role)
SELECT v.username, v.email, v.hash, v.display_name, v.role
FROM (VALUES
  ('director1', 'director1@demo.com', '$2a$10$1BL5GhWamsts6jroKlTMIOkSI8vu5mKZN8EMHGTqhqOAguJCYPWxW', '项目总监', 'director'),
  ('pm1',       'pm1@demo.com',       '$2a$10$1BL5GhWamsts6jroKlTMIOkSI8vu5mKZN8EMHGTqhqOAguJCYPWxW', '王经理',   'member'),
  ('pm2',       'pm2@demo.com',       '$2a$10$1BL5GhWamsts6jroKlTMIOkSI8vu5mKZN8EMHGTqhqOAguJCYPWxW', '陈经理',   'member'),
  ('leader1',   'leader1@demo.com',   '$2a$10$1BL5GhWamsts6jroKlTMIOkSI8vu5mKZN8EMHGTqhqOAguJCYPWxW', '李组长',   'member'),
  ('leader2',   'leader2@demo.com',   '$2a$10$1BL5GhWamsts6jroKlTMIOkSI8vu5mKZN8EMHGTqhqOAguJCYPWxW', '周组长',   'member'),
  ('member1',   'member1@demo.com',   '$2a$10$1BL5GhWamsts6jroKlTMIOkSI8vu5mKZN8EMHGTqhqOAguJCYPWxW', '张三',     'member'),
  ('member2',   'member2@demo.com',   '$2a$10$1BL5GhWamsts6jroKlTMIOkSI8vu5mKZN8EMHGTqhqOAguJCYPWxW', '赵四',     'member'),
  ('member3',   'member3@demo.com',   '$2a$10$1BL5GhWamsts6jroKlTMIOkSI8vu5mKZN8EMHGTqhqOAguJCYPWxW', '孙七',     'member')
) AS v(username, email, hash, display_name, role)
WHERE NOT EXISTS (SELECT 1 FROM users WHERE users.username = v.username);

-- 2. 项目
INSERT INTO projects (name, description, status, created_by, start_date, end_date)
SELECT v.name, v.description, v.status,
       (SELECT id FROM users WHERE username = v.created_by),
       v.start_date::date, v.end_date::date
FROM (VALUES
  ('智慧园区平台', '面向园区运营的一体化管理平台，包含门禁、能耗、访客、招商等模块', 'active', 'director1', CURRENT_DATE - 90, CURRENT_DATE + 90),
  ('大模型项目',   '基于大模型的智能客服系统建设，含知识库、Agent 编排、评测体系',   'active', 'director1', CURRENT_DATE - 60, CURRENT_DATE + 120)
) AS v(name, description, status, created_by, start_date, end_date)
WHERE NOT EXISTS (SELECT 1 FROM projects WHERE projects.name = v.name);

-- 3. 项目小组
INSERT INTO project_groups (project_id, name, leader_id)
SELECT (SELECT id FROM projects WHERE name = v.project_name), v.group_name,
       (SELECT id FROM users WHERE username = v.leader)
FROM (VALUES
  ('智慧园区平台', '前端组', 'leader1'),
  ('智慧园区平台', '后端组', 'leader2'),
  ('大模型项目',   '算法组', 'leader1'),
  ('大模型项目',   '应用组', 'leader2')
) AS v(project_name, group_name, leader)
WHERE NOT EXISTS (
  SELECT 1 FROM project_groups pg
  JOIN projects p ON p.id = pg.project_id
  WHERE p.name = v.project_name AND pg.name = v.group_name
);

-- 4. 项目成员
INSERT INTO project_members (project_id, user_id, project_role, group_id)
SELECT (SELECT id FROM projects WHERE name = v.project_name),
       (SELECT id FROM users WHERE username = v.username),
       v.project_role,
       CASE WHEN v.group_name IS NULL THEN NULL
            ELSE (SELECT pg.id FROM project_groups pg
                  JOIN projects p ON p.id = pg.project_id
                  WHERE p.name = v.project_name AND pg.name = v.group_name) END
FROM (VALUES
  ('智慧园区平台', 'pm1',     'manager', NULL),
  ('智慧园区平台', 'leader1', 'leader',  '前端组'),
  ('智慧园区平台', 'leader2', 'leader',  '后端组'),
  ('智慧园区平台', 'member1', 'member',  '前端组'),
  ('智慧园区平台', 'member2', 'member',  '前端组'),
  ('智慧园区平台', 'member3', 'member',  '后端组'),
  ('大模型项目',   'pm2',     'manager', NULL),
  ('大模型项目',   'member1', 'member',  NULL),
  ('大模型项目',   'member2', 'member',  NULL)
) AS v(project_name, username, project_role, group_name)
WHERE NOT EXISTS (
  SELECT 1 FROM project_members pm
  JOIN projects p ON p.id = pm.project_id
  JOIN users u ON u.id = pm.user_id
  WHERE p.name = v.project_name AND u.username = v.username
);

-- 4.1 跨组成员示例：张三主属前端组，同时参与后端组（一人多组）
INSERT INTO project_group_members (project_id, user_id, group_id)
SELECT (SELECT id FROM projects WHERE name = '智慧园区平台'),
       (SELECT id FROM users WHERE username = 'member1'),
       (SELECT pg.id FROM project_groups pg
        JOIN projects p ON p.id = pg.project_id
        WHERE p.name = '智慧园区平台' AND pg.name = '后端组')
WHERE NOT EXISTS (
  SELECT 1 FROM project_group_members pgm
  JOIN project_groups pg ON pg.id = pgm.group_id
  JOIN projects p ON p.id = pgm.project_id
  JOIN users u ON u.id = pgm.user_id
  WHERE p.name = '智慧园区平台' AND u.username = 'member1' AND pg.name = '后端组'
);

-- 5. 工作日志（近两周）
INSERT INTO work_logs (user_id, project_id, log_date, content, hours)
SELECT (SELECT id FROM users WHERE username = v.username),
       (SELECT id FROM projects WHERE name = v.project_name),
       (CURRENT_DATE - v.days_ago)::date,
       v.content,
       v.hours
FROM (VALUES
  ('member1', '智慧园区平台', 1, '完成登录页开发，联调门禁接口；修复访客列表分页问题；参加前端组周会', 8.0),
  ('member1', '智慧园区平台', 2, '开发能耗监控图表组件，接入实时数据；优化打包体积，首屏减少 30%', 8.0),
  ('member1', '智慧园区平台', 3, '与后端联调访客预约流程；编写组件单测，覆盖率达 80%', 7.5),
  ('member1', '智慧园区平台', 4, '修复 3 个测试环境 bug；评审赵四的 PR；整理前端开发规范文档', 8.0),
  ('member1', '智慧园区平台', 7, '完成招商模块静态页；配合 UI 调整视觉细节', 8.0),
  ('member1', '智慧园区平台', 8, '开发大模型项目知识库前端页面，接入向量检索接口', 6.0),
  ('member1', '智慧园区平台', 9, '与后端组联调门禁设备接入协议；完成前端设备状态监控页；处理线上反馈 2 个问题', 8.0),
  ('member2', '智慧园区平台', 1, '编写访客预约模块后端接口；完成单元测试', 8.0),
  ('member2', '智慧园区平台', 2, '对接短信平台，访客到访通知上线；修复时区计算 bug', 8.5),
  ('member2', '智慧园区平台', 3, '数据库慢查询优化，访客列表接口耗时从 800ms 降至 120ms', 7.0),
  ('member2', '智慧园区平台', 4, '编写接口文档；参加需求评审会', 8.0),
  ('member2', '智慧园区平台', 8, '大模型项目数据清洗脚本开发，处理 10 万条历史工单', 8.0),
  ('member2', '智慧园区平台', 9, '智慧园区平台访客模块压测，出具压测报告', 8.0),
  ('member3', '智慧园区平台', 1, '后端组开发：门禁设备接入网关开发，支持 3 类设备协议', 8.0),
  ('member3', '智慧园区平台', 2, '网关性能压测与调优，吞吐提升 40%；编写部署文档', 8.0),
  ('member3', '智慧园区平台', 3, '修复设备离线重连问题；评审代码', 8.0),
  ('member3', '智慧园区平台', 4, '开发能耗数据采集定时任务；接入消息队列', 7.5),
  ('member3', '智慧园区平台', 8, '编写网关单元测试；配合运维上线', 8.0),
  ('leader1', '智慧园区平台', 1, '前端组任务拆解与分配；评审 2 个 PR；解决跨域配置问题', 8.0),
  ('leader1', '智慧园区平台', 2, '主持前端组周会；制定组件规范；协助排查打包问题', 8.0),
  ('leader1', '智慧园区平台', 3, '招商模块技术方案评审；跟进成员任务进度', 8.0),
  ('leader1', '智慧园区平台', 8, '大模型项目前端选型调研，输出技术调研报告', 8.0),
  ('leader2', '智慧园区平台', 1, '后端组排期评审；门禁网关方案评审', 8.0),
  ('leader2', '智慧园区平台', 2, '组织后端组代码评审；梳理数据库索引优化项', 8.0),
  ('leader2', '智慧园区平台', 4, '能耗采集链路方案设计；协调设备厂商联调', 8.0),
  ('leader2', '智慧园区平台', 9, '后端组周会；跟进成员联调进度', 8.0),
  ('pm1',     '智慧园区平台', 1, '项目周例会，同步各小组进度；协调资源解决测试环境问题', 8.0),
  ('pm1',     '智慧园区平台', 2, '与客户确认招商模块需求；调整迭代计划', 8.0),
  ('pm1',     '智慧园区平台', 4, '编写项目周报；评估本期风险与人力缺口', 8.0),
  ('pm1',     '智慧园区平台', 9, '项目里程碑评审；制定下阶段计划', 8.0),
  ('pm2',     '大模型项目',   1, '大模型项目启动会；知识库方案评审', 8.0),
  ('pm2',     '大模型项目',   2, '制定评测指标体系；与算法团队对齐接口', 8.0),
  ('pm2',     '大模型项目',   3, '跟进数据清洗进度；Agent 编排方案评审', 8.0),
  ('pm2',     '大模型项目',   4, '项目周报；下阶段排期确认', 8.0),
  ('director1', '智慧园区平台', 1, '听取两个项目汇报，评审里程碑计划', 8.0),
  ('director1', '智慧园区平台', 4, '季度经营分析；项目预算评审', 8.0),
  ('director1', '大模型项目',   2, '大模型项目战略对齐评审；确定二期范围', 8.0)
) AS v(username, project_name, days_ago, content, hours)
WHERE NOT EXISTS (
  SELECT 1 FROM work_logs wl
  JOIN users u ON u.id = wl.user_id
  WHERE u.username = v.username AND wl.log_date = (CURRENT_DATE - v.days_ago)::date
);

-- 5.1 跨组日志示例：张三 9 天前的日志同时标记前端组(5h)与后端组(3h)
INSERT INTO work_log_groups (log_id, group_id, hours)
SELECT wl.id, pg.id, v.hours
FROM (VALUES ('前端组', 5.0), ('后端组', 3.0)) AS v(group_name, hours)
JOIN projects p ON p.name = '智慧园区平台'
JOIN project_groups pg ON pg.project_id = p.id AND pg.name = v.group_name
JOIN work_logs wl ON wl.project_id = p.id
JOIN users u ON u.id = wl.user_id AND u.username = 'member1'
WHERE wl.log_date = (CURRENT_DATE - 9)::date
  AND NOT EXISTS (SELECT 1 FROM work_log_groups wlg WHERE wlg.log_id = wl.id);

-- 6. 用户自定义提示词（演示：张三有一个自定义默认提示词）
INSERT INTO user_prompts (user_id, type, name, content, is_default)
SELECT (SELECT id FROM users WHERE username = 'member1'),
       'log_optimize', '技术风日志优化',
'你是一位资深研发工程师，请将我的工作日志整理为技术团队风格：
1. 按【今日完成】【问题与解决】【明日计划】三段组织
2. 技术细节保留（接口名、指标数字、耗时等）
3. 每条工作用一行简要概括 + 关键量化数据
4. 客观陈述，不夸大

我的日志如下：', TRUE
WHERE NOT EXISTS (
  SELECT 1 FROM user_prompts up
  JOIN users u ON u.id = up.user_id
  WHERE u.username = 'member1' AND up.type = 'log_optimize'
);

-- 7. 场景提示词组（幂等：按 用户+名称 判断）
-- 角色类日志优化：需求分析（member1）/ 数据工程（member2）/ 智能体开发（member3）
-- 周报类（director1）：公司领导 / 甲方项目组 / 集团管理部门 / 公司简报
INSERT INTO user_prompts (user_id, type, name, content, is_default)
SELECT (SELECT id FROM users WHERE username = v.username),
       v.type, v.name, v.content, FALSE
FROM (VALUES
  ('member1', 'log_optimize', '需求分析日志优化',
'你是一位资深需求分析师，请将我的工作记录整理为专业的工作日志：
1. 按【今日完成】【问题与解决】【明日计划】三段组织
2. 突出需求分析要素：需求调研（对象/方式/结论）、需求文档（PRD 章节与评审状态）、原型与流程设计、需求评审与变更、与干系人的对齐结论
3. 明确需求状态：调研中/已评审/开发中/已验收，注明需求编号与优先级
4. 记录关键决策与依据（为什么做/不做、方案取舍），便于追溯
5. 客观陈述，语言业务化、结论清晰

我的工作记录如下：'),
  ('member2', 'log_optimize', '数据工程日志优化',
'你是一位资深数据工程专家，请将我的工作记录整理为专业的工作日志：
1. 按【今日完成】【问题与解决】【明日计划】三段组织
2. 突出数据工程要素：数据管道/ETL 任务、数据模型与表结构、调度与依赖、数据质量（一致性/完整性/及时性）、数据量与性能指标
3. 量化优先：处理数据量（万/亿行）、任务耗时、失败重试次数、存储与计算资源变化
4. 排障过程按 现象→定位→根因→措施 组织，便于复用
5. 客观陈述，不夸大，保留关键技术细节

我的工作记录如下：'),
  ('member3', 'log_optimize', '智能体开发日志优化',
'你是一位资深 AI 应用工程师，请将我的工作记录整理为专业的工作日志：
1. 按【今日完成】【问题与解决】【明日计划】三段组织
2. 突出智能体开发要素：提示词设计与调优、Agent 编排与工具调用、知识库/RAG（召回、切片策略）、模型效果评测（准确率/幻觉率/时延）、上下文与成本优化
3. 量化优先：评测集规模、指标提升幅度（如召回率 62%→78%）、Token 成本变化、并发与时延数据
4. 记录关键实验结论（有效与无效的方案都要写），便于迭代复用
5. 客观陈述，不编造评测数据

我的工作记录如下：'),
  ('director1', 'report', '公司领导周报',
'你是汇报助手，请根据项目工作日志，生成呈报公司领导的{REPORT_TYPE}。阅读对象是公司高层，关注经营结果与风险，语言精炼、结论先行。
要求：
1. 使用 Markdown 格式，篇幅控制在一页以内
2. 结构：一、总体进展（一句话结论 + 完成率/里程碑状态）；二、关键成果（3~5 条，量化）；三、问题与需领导决策事项（每条附建议方案）；四、下周重点
3. 只写领导关心的：里程碑、交付物、资源缺口、重大风险，技术细节一笔带过
4. 不编造数据；无决策事项则省略该节

工作日志记录如下：
'),
  ('director1', 'report', '甲方项目组周报',
'你是项目汇报助手，请根据项目工作日志，生成提交甲方项目组的{REPORT_TYPE}。阅读对象是甲方项目负责人与监理，语气正式、要素完整、可核查。
要求：
1. 使用 Markdown 格式
2. 结构：一、本周计划完成情况（计划 vs 实际，含偏差说明）；二、本周实际工作内容（按模块/小组分组）；三、下周工作计划（任务+责任人+完成时间）；四、需甲方协调配合事项；五、风险与问题
3. 用合同/SOW 与里程碑语言表述，交付物写清名称与验收标准
4. 数据必须来自日志，不虚构进度

工作日志记录如下：
'),
  ('director1', 'report', '集团管理部门周报',
'你是汇报助手，请根据项目工作日志，生成报送集团管理部门的{REPORT_TYPE}。阅读对象是集团职能管理部门，关注合规、规范与整体经营指标，格式规范严谨。
要求：
1. 使用 Markdown 格式
2. 结构：一、项目基本情况（阶段/投资执行/人员到位）；二、本期进展摘要（对照计划）；三、指标数据（工作量、投入工时、预算执行率等，用表格）；四、重大事项报告（风险/变更/合规事项）；五、下期工作安排
3. 表述规范正式，避免口语与技术黑话；数据用表格呈现
4. 不编造数据，缺失指标标注"待补充"

工作日志记录如下：
'),
  ('director1', 'report', '公司简报',
'你是企业内刊编辑，请根据项目工作日志，生成用于公司内部简报的{REPORT_TYPE}片段。阅读对象是全公司同事，风格轻快、有温度、易传播。
要求：
1. 使用 Markdown 格式，300~500 字
2. 结构：本期亮点（2~3 条，故事化表达）+ 数据速览（一行量化成绩）+ 团队风采（如有协作/攻坚事例点一句）
3. 弱化问题与风险（另行内部汇报），突出进展、成果与团队付出
4. 语言通俗，少用专业术语；不编造内容

工作日志记录如下：
')
) AS v(username, type, name, content)
WHERE NOT EXISTS (
  SELECT 1 FROM user_prompts up
  JOIN users u ON u.id = up.user_id
  WHERE u.username = v.username AND up.name = v.name
);
`;

async function initDb() {
  console.log('开始初始化数据库...');
  await query(CREATE_TABLES_SQL);
  console.log('所有表创建完成');

  // 种子数据（幂等插入，显式类型转换避免参数类型推导不一致）
  // log_optimize / log_review / report 为随版本演进的规范类提示词：
  // - 仅在种子版本变化时才更新，避免每次启动覆盖系统管理员在页面上的修改；
  // - 管理员手工修改过的类型（sp_customized_* 标记）即使版本变化也不再覆盖；
  // - 不覆盖用户自建提示词（user_prompts）
  const seedVersionRow = await query<{ config_value: string | null }>(
    `SELECT config_value FROM system_config WHERE config_key = 'system_prompt_seed_version'`
  );
  const needSeedUpdate =
    (seedVersionRow.rows[0]?.config_value ?? '') !== SYSTEM_PROMPT_SEED_VERSION;

  for (const p of SYSTEM_PROMPT_SEEDS) {
    if (needSeedUpdate && EVOLVING_PROMPT_TYPES.includes(p.type)) {
      const customizedRow = await query<{ config_value: string | null }>(
        `SELECT config_value FROM system_config WHERE config_key = $1`,
        [`${PROMPT_CUSTOMIZED_KEY_PREFIX}${p.type}`]
      );
      if (!customizedRow.rows[0]?.config_value) {
        await query(
          `UPDATE system_prompts SET name = $1::varchar, content = $2::text WHERE type = $3::varchar`,
          [p.name, p.content, p.type]
        );
      }
    }
    await query(
      `INSERT INTO system_prompts (type, name, content)
       SELECT $1::varchar, $2::varchar, $3::text
       WHERE NOT EXISTS (SELECT 1 FROM system_prompts WHERE type = $1::varchar)`,
      [p.type, p.name, p.content]
    );
  }

  if (needSeedUpdate) {
    await query(
      `INSERT INTO system_config (config_key, config_value, description)
       VALUES ('system_prompt_seed_version', $1::text, '系统提示词种子版本')
       ON CONFLICT (config_key) DO UPDATE SET config_value = $1::text, updated_at = NOW()`,
      [SYSTEM_PROMPT_SEED_VERSION]
    );
  }
  console.log(
    `系统默认提示词已初始化（${SYSTEM_PROMPT_SEEDS.length} 条，种子${needSeedUpdate ? '已刷新' : '未变更'}）`
  );

  for (const c of CONFIG_SEEDS) {
    await query(
      `INSERT INTO system_config (config_key, config_value, description)
       SELECT $1::varchar, $2::text, $3::varchar
       WHERE NOT EXISTS (SELECT 1 FROM system_config WHERE config_key = $1::varchar)`,
      [c.key, c.value, c.desc]
    );
  }
  console.log(`系统配置已初始化（${CONFIG_SEEDS.length} 项）`);

  // 演示数据：默认关闭（内网生产部署不插入演示账号），SEED_DEMO=true 时启用
  if (process.env.SEED_DEMO === 'true') {
    // 仅首次（无用户）时插入
    const cntRes = await query<{ cnt: number }>('SELECT COUNT(*)::int AS cnt FROM users');
    if (cntRes.rows[0].cnt === 0) {
      await query(DEMO_SEED_SQL);
      console.log('演示数据已初始化（8 个演示账号，密码 PmLog@2026!Secure）');
    } else {
      console.log(`数据库已有 ${cntRes.rows[0].cnt} 个用户，跳过演示数据`);
    }

    // 幂等同步演示账号密码（保证部署后密码与代码一致，即使账号已存在）
    const DEMO_USERNAMES = ['director1', 'pm1', 'pm2', 'leader1', 'leader2', 'member1', 'member2', 'member3'];
    const syncRes = await query(
      `UPDATE users SET password_hash = $1::varchar, updated_at = NOW() WHERE username = ANY($2::varchar[])`,
      ['$2a$10$1BL5GhWamsts6jroKlTMIOkSI8vu5mKZN8EMHGTqhqOAguJCYPWxW', DEMO_USERNAMES]
    );
    console.log(`演示账号密码已同步（影响 ${syncRes.rowCount} 行）`);
  }

  // 旧库迁移：reports 表增加 group_id 列（小组周报归属；幂等）
  await query(
    `ALTER TABLE reports ADD COLUMN IF NOT EXISTS group_id INTEGER REFERENCES project_groups(id)`
  );

  // 旧库迁移：将 project_members.group_id 回填到多组关系表
  // （幂等；放在种子数据之后，保证首次初始化的主组归属也进入多组表）
  await query(
    `INSERT INTO project_group_members (project_id, user_id, group_id)
     SELECT pm.project_id, pm.user_id, pm.group_id
     FROM project_members pm
     WHERE pm.group_id IS NOT NULL
     ON CONFLICT (project_id, user_id, group_id) DO NOTHING`
  );

  // 旧库迁移：work_logs 增加 source（填报版本）与 ai_score（AI 质检得分）列
  // （幂等，新库建表已含则跳过；历史日志 source 默认 v1，完整保留）
  await query(`ALTER TABLE work_logs ADD COLUMN IF NOT EXISTS source VARCHAR(10) NOT NULL DEFAULT 'v1'`);
  await query(`ALTER TABLE work_logs ADD COLUMN IF NOT EXISTS ai_score INTEGER`);
  await query(
    `ALTER TABLE reports ADD COLUMN IF NOT EXISTS group_id INTEGER REFERENCES project_groups(id) ON DELETE SET NULL`
  );
  // AI 消息表增加 think（AI 思考过程）列
  await query(`ALTER TABLE ai_messages ADD COLUMN IF NOT EXISTS think TEXT`);

  const res = await query('SELECT COUNT(*)::int AS cnt FROM users');
  console.log(`当前用户数: ${res.rows[0].cnt}`);
  console.log('数据库初始化成功');
}

if (require.main === module) {
  // 作为独立脚本运行时才关闭连接池
  initDb()
    .then(async () => {
      await pool.end();
    })
    .catch((err) => {
      console.error('数据库初始化失败:', err);
      process.exit(1);
    });
}

export default initDb;
