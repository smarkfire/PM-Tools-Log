-- ============================================================
-- MateLog 脉络 - 数据库表结构基线（v1.6.0）
-- 数据库: PostgreSQL 12+
-- 说明: 全新建库基线，幂等脚本，可重复执行
--   已含 v1.0.0 ~ v1.6.0 全部结构（含项目计划管理 10 张表）
--   与 server/src/scripts/initDb.ts、server/sql/upgrade_v1.5.0_to_v1.6.0_plan.sql
--   的字段类型、默认值、约束、索引名、字段注释保持一致
-- 旧库升级: 按顺序执行 server/sql/upgrade_v1.*.sql，或部署后由 initDb 自动幂等迁移
-- ============================================================

-- 用户表
CREATE TABLE IF NOT EXISTS users (
  id            SERIAL PRIMARY KEY,
  username      VARCHAR(50)  NOT NULL UNIQUE,
  email         VARCHAR(100) NOT NULL UNIQUE,
  password_hash VARCHAR(200) NOT NULL,
  display_name  VARCHAR(50)  NOT NULL,
  role          VARCHAR(20)  NOT NULL DEFAULT 'member', -- director(项目总监) / admin(系统管理员) / manager / leader / member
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

-- 项目小组多对多表（跨组协作：一名成员可同时属于多个小组）
CREATE TABLE IF NOT EXISTS project_group_members (
  id         SERIAL PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  group_id   INTEGER NOT NULL REFERENCES project_groups(id) ON DELETE CASCADE,
  UNIQUE (project_id, user_id, group_id)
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
  source            VARCHAR(10) NOT NULL DEFAULT 'v1', -- v1 旧版填报 / v2 对话式新版
  ai_score          INTEGER,                            -- AI 质量检查得分（0~100，新版填报）
  created_at        TIMESTAMP   NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMP   NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, log_date)
);

-- 工作日志-小组多对多表（一篇日志标记涉及的小组，并记录各小组分配的工时）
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
  scope          VARCHAR(20)  NOT NULL,             -- personal / project
  user_id        INTEGER      NOT NULL REFERENCES users(id),
  target_user_id INTEGER      REFERENCES users(id),
  project_id     INTEGER      REFERENCES projects(id),
  group_id       INTEGER      REFERENCES project_groups(id) ON DELETE SET NULL, -- 项目报告可指定小组
  period_start   DATE         NOT NULL,
  period_end     DATE         NOT NULL,
  content        TEXT         NOT NULL,
  ai_provider    VARCHAR(20),
  created_at     TIMESTAMP    NOT NULL DEFAULT NOW()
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

-- 跨周修改审批表（本周以前的日志/报告需提交申请，上级审批通过后方可修改一次）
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

-- 用户反馈表（使用意见收集，管理员回复并标记已处理）
CREATE TABLE IF NOT EXISTS feedback (
  id          SERIAL PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  content     TEXT NOT NULL,
  contact     VARCHAR(100),                        -- 联系方式（可选）
  status      VARCHAR(20) NOT NULL DEFAULT 'pending', -- pending / processed
  admin_reply TEXT,                               -- 管理员回复
  created_at  TIMESTAMP NOT NULL DEFAULT NOW()
);

-- 版本记录表（软件版本更新历史，发布后自动通知全员）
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

-- ============================================================
-- 项目计划管理（v1.6.0，10 张增量表；与 upgrade_v1.5.0_to_v1.6.0_plan.sql / initDb.ts 一致）
-- ============================================================

-- 项目计划主表（一项目一计划；version 为并发锁版本）
CREATE TABLE IF NOT EXISTS project_plans (
  id          SERIAL PRIMARY KEY,
  project_id  INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name        VARCHAR(100) NOT NULL DEFAULT '项目计划',
  description TEXT,
  start_date  DATE,
  end_date    DATE,
  calendar    JSONB NOT NULL DEFAULT '{"workdays":[1,2,3,4,5],"holidays":[]}'::jsonb, -- 工作日历
  settings    JSONB NOT NULL DEFAULT '{}'::jsonb,  -- 甘特图 / 表格主题 / WBS 前缀等
  version     INTEGER NOT NULL DEFAULT 1,          -- 乐观锁（并发锁版本，区别于 plan_versions.version_no）
  created_by  INTEGER REFERENCES users(id),
  created_at  TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMP NOT NULL DEFAULT NOW(),
  UNIQUE (project_id)
);

-- 计划任务 / 子任务 / 里程碑（邻接表 + 排序）
CREATE TABLE IF NOT EXISTS plan_tasks (
  id             SERIAL PRIMARY KEY,
  plan_id        INTEGER NOT NULL REFERENCES project_plans(id) ON DELETE CASCADE,
  project_id     INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE, -- 冗余，便于权限过滤
  parent_id      INTEGER REFERENCES plan_tasks(id) ON DELETE CASCADE,
  wbs_code       VARCHAR(64),          -- 缓存值，可空；结构变更时重算
  depth          SMALLINT NOT NULL DEFAULT 0,
  sort_order     NUMERIC(20,6) NOT NULL DEFAULT 0,
  name           VARCHAR(500) NOT NULL,
  task_type      VARCHAR(20) NOT NULL DEFAULT 'task'
                 CHECK (task_type IN ('task','summary','milestone')),
  start_date     DATE,
  end_date       DATE,
  duration_days  NUMERIC(8,2) NOT NULL DEFAULT 0,
  progress       SMALLINT NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
  priority       VARCHAR(10) NOT NULL DEFAULT 'none'
                 CHECK (priority IN ('highest','high','normal','low','lowest','none')),
  schedule_mode  VARCHAR(10) NOT NULL DEFAULT 'auto'
                 CHECK (schedule_mode IN ('auto','manual')),
  is_collapsed   BOOLEAN NOT NULL DEFAULT FALSE,
  notes          TEXT,
  cell_styles    JSONB NOT NULL DEFAULT '{}'::jsonb, -- 稀疏单元格样式
  custom_fields  JSONB NOT NULL DEFAULT '{}'::jsonb, -- 自定义列值
  created_by     INTEGER REFERENCES users(id),
  created_at     TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMP NOT NULL DEFAULT NOW()
);

-- 任务依赖（有向边：前置 → 后置；应用层防环）
CREATE TABLE IF NOT EXISTS plan_task_dependencies (
  id             SERIAL PRIMARY KEY,
  plan_id        INTEGER NOT NULL REFERENCES project_plans(id) ON DELETE CASCADE,
  predecessor_id INTEGER NOT NULL REFERENCES plan_tasks(id) ON DELETE CASCADE,
  successor_id   INTEGER NOT NULL REFERENCES plan_tasks(id) ON DELETE CASCADE,
  dep_type       VARCHAR(2) NOT NULL DEFAULT 'FS'
                 CHECK (dep_type IN ('FS','SS','FF','SF')),
  lag_days       NUMERIC(8,2) NOT NULL DEFAULT 0,
  created_at     TIMESTAMP NOT NULL DEFAULT NOW(),
  UNIQUE (predecessor_id, successor_id),
  CHECK (predecessor_id <> successor_id)
);

-- 任务资源分配（服务端校验 user_id 属于 project_members）
CREATE TABLE IF NOT EXISTS plan_task_assignees (
  id             SERIAL PRIMARY KEY,
  plan_id        INTEGER NOT NULL REFERENCES project_plans(id) ON DELETE CASCADE,
  task_id        INTEGER NOT NULL REFERENCES plan_tasks(id) ON DELETE CASCADE,
  user_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  allocation_pct NUMERIC(5,2) NOT NULL DEFAULT 100
                 CHECK (allocation_pct BETWEEN 0 AND 100),
  planned_hours  NUMERIC(8,2),
  role           VARCHAR(50),
  created_at     TIMESTAMP NOT NULL DEFAULT NOW(),
  UNIQUE (task_id, user_id)
);

-- 里程碑交付物（仅名称/说明/排序）
CREATE TABLE IF NOT EXISTS plan_task_deliverables (
  id          SERIAL PRIMARY KEY,
  plan_id     INTEGER NOT NULL REFERENCES project_plans(id) ON DELETE CASCADE,
  task_id     INTEGER NOT NULL REFERENCES plan_tasks(id) ON DELETE CASCADE,
  name        VARCHAR(200) NOT NULL,
  description TEXT,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  created_at  TIMESTAMP NOT NULL DEFAULT NOW()
);

-- 任务链接（超链接 / 附件地址，仅存 URL）
CREATE TABLE IF NOT EXISTS plan_task_links (
  id         SERIAL PRIMARY KEY,
  plan_id    INTEGER NOT NULL REFERENCES project_plans(id) ON DELETE CASCADE,
  task_id    INTEGER NOT NULL REFERENCES plan_tasks(id) ON DELETE CASCADE,
  title      VARCHAR(200) NOT NULL,
  url        TEXT NOT NULL,
  link_type  VARCHAR(20) NOT NULL DEFAULT 'hyperlink'
             CHECK (link_type IN ('hyperlink','attachment')),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

-- 计划列配置（user_id IS NULL 为计划级默认）
CREATE TABLE IF NOT EXISTS plan_columns (
  id          SERIAL PRIMARY KEY,
  plan_id     INTEGER NOT NULL REFERENCES project_plans(id) ON DELETE CASCADE,
  user_id     INTEGER REFERENCES users(id) ON DELETE CASCADE, -- NULL = 计划级默认
  column_key  VARCHAR(50) NOT NULL,
  label       VARCHAR(50),
  visible     BOOLEAN NOT NULL DEFAULT TRUE,
  width       INTEGER NOT NULL DEFAULT 120,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  is_custom   BOOLEAN NOT NULL DEFAULT FALSE,
  config      JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at  TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMP NOT NULL DEFAULT NOW()
);

-- 计划版本快照（JSONB 全量快照 + 元数据）
CREATE TABLE IF NOT EXISTS plan_versions (
  id                       SERIAL PRIMARY KEY,
  plan_id                  INTEGER NOT NULL REFERENCES project_plans(id) ON DELETE CASCADE,
  version_no               INTEGER NOT NULL,          -- 快照版本号，计划内递增
  name                     VARCHAR(100) NOT NULL,
  remark                   TEXT,
  snapshot                 JSONB NOT NULL,             -- 全量快照
  snapshot_schema_version  SMALLINT NOT NULL DEFAULT 1,
  task_count               INTEGER NOT NULL DEFAULT 0,
  is_auto                  BOOLEAN NOT NULL DEFAULT FALSE,
  restored_from_version_id INTEGER REFERENCES plan_versions(id) ON DELETE SET NULL,
  created_by               INTEGER REFERENCES users(id),
  created_at               TIMESTAMP NOT NULL DEFAULT NOW(),
  UNIQUE (plan_id, version_no)
);

-- 免登录分享令牌（token + 密码哈希 + 有效期 + 失败锁定）
CREATE TABLE IF NOT EXISTS plan_shares (
  id               SERIAL PRIMARY KEY,
  plan_id          INTEGER NOT NULL REFERENCES project_plans(id) ON DELETE CASCADE,
  token            VARCHAR(96) NOT NULL UNIQUE,
  password_hash    VARCHAR(200) NOT NULL,
  expires_at       TIMESTAMP NOT NULL,
  options          JSONB NOT NULL DEFAULT '{}'::jsonb,
  failed_attempts  INTEGER NOT NULL DEFAULT 0,
  locked_until     TIMESTAMP,
  revoked_at       TIMESTAMP,
  last_accessed_at TIMESTAMP,
  access_count     INTEGER NOT NULL DEFAULT 0,
  created_by       INTEGER REFERENCES users(id),
  created_at       TIMESTAMP NOT NULL DEFAULT NOW()
);

-- AI 运行记录（生成 / 质检）
CREATE TABLE IF NOT EXISTS plan_ai_runs (
  id              SERIAL PRIMARY KEY,
  plan_id         INTEGER REFERENCES project_plans(id) ON DELETE CASCADE,
  project_id      INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  run_type        VARCHAR(20) NOT NULL CHECK (run_type IN ('generate','review')),
  provider        VARCHAR(20),
  prompt_id       INTEGER,
  prompt_snapshot TEXT,
  input_text      TEXT,
  output_json     JSONB,
  status          VARCHAR(20) NOT NULL DEFAULT 'success',
  error_message   TEXT,
  created_by      INTEGER REFERENCES users(id),
  created_at      TIMESTAMP NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE  project_plans IS '项目计划主表（一项目一计划）';
COMMENT ON COLUMN project_plans.id          IS '主键';
COMMENT ON COLUMN project_plans.project_id  IS '所属项目 ID（唯一，项目删除级联删除计划）';
COMMENT ON COLUMN project_plans.name        IS '计划名称';
COMMENT ON COLUMN project_plans.description IS '计划说明';
COMMENT ON COLUMN project_plans.start_date  IS '计划开始日期';
COMMENT ON COLUMN project_plans.end_date    IS '计划结束日期';
COMMENT ON COLUMN project_plans.calendar    IS '工作日历：{workdays:[1,2,3,4,5], holidays:["2026-10-01"]}';
COMMENT ON COLUMN project_plans.settings    IS '计划设置：WBS 前缀、表格主题、甘特图配置、默认值、版本保留策略等';
COMMENT ON COLUMN project_plans.version     IS '乐观锁版本号（并发控制），不同于快照版本号 plan_versions.version_no';
COMMENT ON COLUMN project_plans.created_by  IS '创建人 ID';
COMMENT ON COLUMN project_plans.created_at  IS '创建时间';
COMMENT ON COLUMN project_plans.updated_at  IS '更新时间';

COMMENT ON TABLE  plan_tasks IS '计划任务 / 子任务 / 里程碑（邻接表 + 排序）';
COMMENT ON COLUMN plan_tasks.id            IS '主键';
COMMENT ON COLUMN plan_tasks.plan_id       IS '所属计划 ID';
COMMENT ON COLUMN plan_tasks.project_id    IS '所属项目 ID（冗余，用于权限过滤与大表查询）';
COMMENT ON COLUMN plan_tasks.parent_id     IS '父任务 ID，根任务为 NULL';
COMMENT ON COLUMN plan_tasks.wbs_code      IS 'WBS 编码缓存（可空，结构变更时重算，不作唯一键）';
COMMENT ON COLUMN plan_tasks.depth         IS '层级深度缓存（根为 0）';
COMMENT ON COLUMN plan_tasks.sort_order    IS '同级排序值（分数索引，NUMERIC(20,6)）';
COMMENT ON COLUMN plan_tasks.name          IS '任务名称';
COMMENT ON COLUMN plan_tasks.task_type     IS '任务类型：task 任务 / summary 摘要 / milestone 里程碑';
COMMENT ON COLUMN plan_tasks.start_date    IS '开始日期';
COMMENT ON COLUMN plan_tasks.end_date      IS '结束日期';
COMMENT ON COLUMN plan_tasks.duration_days IS '工期（天，里程碑为 0）';
COMMENT ON COLUMN plan_tasks.progress      IS '进度百分比（0~100）';
COMMENT ON COLUMN plan_tasks.priority      IS '优先级：highest/high/normal/low/lowest/none';
COMMENT ON COLUMN plan_tasks.schedule_mode IS '排期模式：auto 自动 / manual 手动';
COMMENT ON COLUMN plan_tasks.is_collapsed  IS '是否折叠子任务（界面状态）';
COMMENT ON COLUMN plan_tasks.notes         IS '备注（纯文本，支持换行）';
COMMENT ON COLUMN plan_tasks.cell_styles   IS '稀疏单元格样式 JSONB';
COMMENT ON COLUMN plan_tasks.custom_fields IS '自定义列值 JSONB';
COMMENT ON COLUMN plan_tasks.created_by    IS '创建人 ID';
COMMENT ON COLUMN plan_tasks.created_at    IS '创建时间';
COMMENT ON COLUMN plan_tasks.updated_at    IS '更新时间';

COMMENT ON TABLE  plan_task_dependencies IS '计划任务依赖关系（前置 → 后置）';
COMMENT ON COLUMN plan_task_dependencies.id             IS '主键';
COMMENT ON COLUMN plan_task_dependencies.plan_id        IS '所属计划 ID';
COMMENT ON COLUMN plan_task_dependencies.predecessor_id IS '前置任务 ID';
COMMENT ON COLUMN plan_task_dependencies.successor_id   IS '后置任务 ID';
COMMENT ON COLUMN plan_task_dependencies.dep_type       IS '依赖类型：FS 完成-开始 / SS 开始-开始 / FF 完成-完成 / SF 开始-完成';
COMMENT ON COLUMN plan_task_dependencies.lag_days       IS '滞后天数（可为负，表示提前）';
COMMENT ON COLUMN plan_task_dependencies.created_at     IS '创建时间';

COMMENT ON TABLE  plan_task_assignees IS '计划任务资源分配';
COMMENT ON COLUMN plan_task_assignees.id             IS '主键';
COMMENT ON COLUMN plan_task_assignees.plan_id        IS '所属计划 ID';
COMMENT ON COLUMN plan_task_assignees.task_id        IS '任务 ID';
COMMENT ON COLUMN plan_task_assignees.user_id        IS '分配成员 ID（须属于项目成员）';
COMMENT ON COLUMN plan_task_assignees.allocation_pct IS '投入比例（0~100）';
COMMENT ON COLUMN plan_task_assignees.planned_hours  IS '计划工时';
COMMENT ON COLUMN plan_task_assignees.role           IS '在任务中的角色';
COMMENT ON COLUMN plan_task_assignees.created_at     IS '创建时间';

COMMENT ON TABLE  plan_task_deliverables IS '里程碑交付物（仅名称/说明/排序）';
COMMENT ON COLUMN plan_task_deliverables.id          IS '主键';
COMMENT ON COLUMN plan_task_deliverables.plan_id     IS '所属计划 ID';
COMMENT ON COLUMN plan_task_deliverables.task_id     IS '所属任务 ID';
COMMENT ON COLUMN plan_task_deliverables.name        IS '交付物名称';
COMMENT ON COLUMN plan_task_deliverables.description IS '交付物说明';
COMMENT ON COLUMN plan_task_deliverables.sort_order  IS '排序值';
COMMENT ON COLUMN plan_task_deliverables.created_at  IS '创建时间';

COMMENT ON TABLE  plan_task_links IS '计划任务链接（超链接 / 附件地址）';
COMMENT ON COLUMN plan_task_links.id         IS '主键';
COMMENT ON COLUMN plan_task_links.plan_id    IS '所属计划 ID';
COMMENT ON COLUMN plan_task_links.task_id    IS '所属任务 ID';
COMMENT ON COLUMN plan_task_links.title      IS '链接标题';
COMMENT ON COLUMN plan_task_links.url        IS '链接地址（仅允许 http/https）';
COMMENT ON COLUMN plan_task_links.link_type  IS '链接类型：hyperlink 超链接 / attachment 附件地址';
COMMENT ON COLUMN plan_task_links.sort_order IS '排序值';
COMMENT ON COLUMN plan_task_links.created_at IS '创建时间';

COMMENT ON TABLE  plan_columns IS '计划列配置（计划级默认 + 可选用户级覆盖）';
COMMENT ON COLUMN plan_columns.id         IS '主键';
COMMENT ON COLUMN plan_columns.plan_id    IS '所属计划 ID';
COMMENT ON COLUMN plan_columns.user_id    IS '用户 ID；NULL 表示计划级默认';
COMMENT ON COLUMN plan_columns.column_key IS '列标识（内置列固定；自定义列建议 custom_<uuid>）';
COMMENT ON COLUMN plan_columns.label      IS '列显示名称';
COMMENT ON COLUMN plan_columns.visible    IS '是否显示';
COMMENT ON COLUMN plan_columns.width      IS '列宽（像素）';
COMMENT ON COLUMN plan_columns.sort_order IS '排序值';
COMMENT ON COLUMN plan_columns.is_custom  IS '是否自定义列';
COMMENT ON COLUMN plan_columns.config     IS '列配置 JSONB：类型、选项、样式等';
COMMENT ON COLUMN plan_columns.created_at IS '创建时间';
COMMENT ON COLUMN plan_columns.updated_at IS '更新时间';

COMMENT ON TABLE  plan_shares IS '计划免登录分享令牌';
COMMENT ON COLUMN plan_shares.id               IS '主键';
COMMENT ON COLUMN plan_shares.plan_id          IS '所属计划 ID';
COMMENT ON COLUMN plan_shares.token            IS '分享令牌（高熵随机串，唯一）';
COMMENT ON COLUMN plan_shares.password_hash    IS '访问密码的 bcrypt 哈希';
COMMENT ON COLUMN plan_shares.expires_at       IS '分享过期时间';
COMMENT ON COLUMN plan_shares.options          IS '分享展示选项 JSONB（是否显示备注/资源/交付物/链接/依赖等）';
COMMENT ON COLUMN plan_shares.failed_attempts  IS '连续失败次数';
COMMENT ON COLUMN plan_shares.locked_until     IS '锁定截止时间（失败锁定）';
COMMENT ON COLUMN plan_shares.revoked_at       IS '撤销时间（非空表示已撤销）';
COMMENT ON COLUMN plan_shares.last_accessed_at IS '最近访问时间';
COMMENT ON COLUMN plan_shares.access_count     IS '累计访问次数';
COMMENT ON COLUMN plan_shares.created_by       IS '创建人 ID';
COMMENT ON COLUMN plan_shares.created_at       IS '创建时间';

COMMENT ON TABLE  plan_ai_runs IS '计划 AI 运行记录（生成 / 质检）';
COMMENT ON COLUMN plan_ai_runs.id              IS '主键';
COMMENT ON COLUMN plan_ai_runs.plan_id         IS '所属计划 ID（可为空，如计划尚未创建）';
COMMENT ON COLUMN plan_ai_runs.project_id      IS '所属项目 ID';
COMMENT ON COLUMN plan_ai_runs.run_type        IS '运行类型：generate 生成 / review 质检';
COMMENT ON COLUMN plan_ai_runs.provider        IS 'AI 提供方：qwen / deepseek';
COMMENT ON COLUMN plan_ai_runs.prompt_id       IS '使用的提示词 ID';
COMMENT ON COLUMN plan_ai_runs.prompt_snapshot IS '提示词快照（便于复现）';
COMMENT ON COLUMN plan_ai_runs.input_text      IS '输入摘要';
COMMENT ON COLUMN plan_ai_runs.output_json     IS 'AI 输出 JSONB';
COMMENT ON COLUMN plan_ai_runs.status          IS '运行状态：success / failed';
COMMENT ON COLUMN plan_ai_runs.error_message   IS '失败原因';
COMMENT ON COLUMN plan_ai_runs.created_by      IS '操作人 ID';
COMMENT ON COLUMN plan_ai_runs.created_at      IS '创建时间';

COMMENT ON TABLE  plan_versions IS '计划版本快照（JSONB 全量快照 + 元数据）';
COMMENT ON COLUMN plan_versions.id                       IS '主键';
COMMENT ON COLUMN plan_versions.plan_id                  IS '所属计划 ID';
COMMENT ON COLUMN plan_versions.version_no               IS '快照版本号（计划内递增）';
COMMENT ON COLUMN plan_versions.name                     IS '版本名称';
COMMENT ON COLUMN plan_versions.remark                   IS '版本说明';
COMMENT ON COLUMN plan_versions.snapshot                 IS '计划全量快照 JSONB';
COMMENT ON COLUMN plan_versions.snapshot_schema_version  IS '快照结构版本（用于演进与恢复校验）';
COMMENT ON COLUMN plan_versions.task_count               IS '快照内任务数量';
COMMENT ON COLUMN plan_versions.is_auto                  IS '是否自动快照（如恢复前自动快照）';
COMMENT ON COLUMN plan_versions.restored_from_version_id IS '恢复来源版本 ID（自关联）';
COMMENT ON COLUMN plan_versions.created_by               IS '创建人 ID';
COMMENT ON COLUMN plan_versions.created_at               IS '创建时间';

-- 索引
CREATE INDEX IF NOT EXISTS idx_work_logs_user     ON work_logs(user_id);
CREATE INDEX IF NOT EXISTS idx_work_logs_project  ON work_logs(project_id);
CREATE INDEX IF NOT EXISTS idx_work_logs_date     ON work_logs(log_date);
CREATE INDEX IF NOT EXISTS idx_project_members_user ON project_members(user_id);
CREATE INDEX IF NOT EXISTS idx_ai_messages_conv   ON ai_messages(conversation_id);
CREATE INDEX IF NOT EXISTS idx_user_prompts_user  ON user_prompts(user_id);
CREATE INDEX IF NOT EXISTS idx_reports_project    ON reports(project_id);
CREATE INDEX IF NOT EXISTS idx_project_group_members_group ON project_group_members(group_id);
CREATE INDEX IF NOT EXISTS idx_project_group_members_user  ON project_group_members(user_id);
CREATE INDEX IF NOT EXISTS idx_work_log_groups_log        ON work_log_groups(log_id);
CREATE INDEX IF NOT EXISTS idx_work_log_groups_group      ON work_log_groups(group_id);
CREATE INDEX IF NOT EXISTS idx_edit_approvals_user        ON edit_approvals(user_id);
CREATE INDEX IF NOT EXISTS idx_notifications_user         ON notifications(user_id, is_read);
CREATE INDEX IF NOT EXISTS idx_feedback_user              ON feedback(user_id);
CREATE INDEX IF NOT EXISTS idx_todo_items_user_date       ON todo_items(user_id, todo_date);

-- 项目计划管理索引
CREATE INDEX IF NOT EXISTS idx_plan_tasks_plan        ON plan_tasks(plan_id);
CREATE INDEX IF NOT EXISTS idx_plan_tasks_project     ON plan_tasks(project_id);
CREATE INDEX IF NOT EXISTS idx_plan_tasks_parent      ON plan_tasks(parent_id);
CREATE INDEX IF NOT EXISTS idx_plan_tasks_sort        ON plan_tasks(plan_id, parent_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_plan_deps_plan         ON plan_task_dependencies(plan_id);
CREATE INDEX IF NOT EXISTS idx_plan_deps_pred         ON plan_task_dependencies(predecessor_id);
CREATE INDEX IF NOT EXISTS idx_plan_deps_succ         ON plan_task_dependencies(successor_id);
CREATE INDEX IF NOT EXISTS idx_plan_assignees_plan    ON plan_task_assignees(plan_id);
CREATE INDEX IF NOT EXISTS idx_plan_assignees_user    ON plan_task_assignees(user_id);
CREATE INDEX IF NOT EXISTS idx_plan_deliverables_task ON plan_task_deliverables(task_id);
CREATE INDEX IF NOT EXISTS idx_plan_links_task        ON plan_task_links(task_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_plan_columns_default
  ON plan_columns(plan_id, column_key) WHERE user_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_plan_columns_user
  ON plan_columns(plan_id, user_id, column_key) WHERE user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_plan_versions_plan ON plan_versions(plan_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_plan_versions_auto ON plan_versions(plan_id, is_auto, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_plan_shares_plan   ON plan_shares(plan_id);
