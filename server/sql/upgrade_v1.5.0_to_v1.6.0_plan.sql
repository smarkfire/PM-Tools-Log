-- ============================================================
-- MateLog 脉络 数据库升级脚本：v1.5.x → v1.6.0（项目计划管理）
-- 生成依据：项目计划管理功能方案_20261202_1713.md（第 4 章 数据模型）
--          与 server/src/scripts/initDb.ts 建表逻辑完全一致
--
-- 适用版本：v1.5.x（含 v1.5.0 ~ v1.5.3）→ v1.6.0
-- 变更内容（纯新增，不修改、不删除任何已有表与业务数据）：
--   1. project_plans            项目计划主表（一项目一计划）
--   2. plan_tasks               任务 / 子任务 / 里程碑（邻接表 + sort_order）
--   3. plan_task_dependencies   前置 / 后置依赖（FS/SS/FF/SF + lag）
--   4. plan_task_assignees      任务资源分配（引用项目成员）
--   5. plan_task_deliverables   里程碑交付物（仅名称/说明/排序）
--   6. plan_task_links          任务链接（超链接 / 附件地址，仅存 URL）
--   7. plan_columns             列配置（计划级默认 + 可选用户级覆盖）
--   8. plan_versions            计划版本快照（JSONB 全量快照 + 元数据）
--   9. plan_shares              免登录分享（token + 密码哈希 + 有效期 + 失败锁定）
--  10. plan_ai_runs             AI 运行记录（提示词快照与输出，可选实现）
--
-- 特性：幂等，可重复执行；仅新增表/索引/注释，执行前后均不影响历史数据
--
-- 执行顺序（务必按此顺序）：
--   1) 发布前备份数据库（见下方“发布前备份”）
--   2) 确认目标库已具备 v1.5.x 结构（users、projects、project_members 等表已存在）
--   3) 整体执行本文件一次（事务内自动提交；可重复执行）
--   4) 按文件末尾“验证”逐条核对
--   5) 部署 v1.6.0 代码（服务启动时 initDb 也会幂等建表，与本文件结果一致）
--
-- 发布前备份（任选其一，二选一即可）：
--   pg_dump -h <主机> -p 5432 -U <用户> -Fc -d <数据库名> > backup_before_v1.6.0.dump
--   pg_dump -h <主机> -p 5432 -U <用户> -Fp -d <数据库名> > backup_before_v1.6.0.sql
--
-- 回滚提示：
--   本脚本只新增表，回滚即删除本脚本新建的 10 张表（按依赖逆序）。
--   回滚会丢失计划相关数据；如需保留，请先单独导出这 10 张表。
--   回滚 SQL 见文件末尾“回滚（默认注释，确认后再执行）”。
--
-- 用法：在 Supabase SQL Editor 或 psql 中整体执行一次即可
--   psql -h localhost -p 5432 -U <用户> -d <数据库名> -f server/sql/upgrade_v1.5.0_to_v1.6.0_plan.sql
-- ============================================================


-- ------------------------------------------------------------
-- 1. project_plans 项目计划主表
--    一项目一计划（UNIQUE(project_id)）；version 为并发锁版本
-- ------------------------------------------------------------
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


-- ------------------------------------------------------------
-- 2. plan_tasks 任务 / 子任务 / 里程碑
--    结构真相：parent_id + sort_order；wbs_code / depth 为可重算缓存
-- ------------------------------------------------------------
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

CREATE INDEX IF NOT EXISTS idx_plan_tasks_plan        ON plan_tasks(plan_id);
CREATE INDEX IF NOT EXISTS idx_plan_tasks_project     ON plan_tasks(project_id);
CREATE INDEX IF NOT EXISTS idx_plan_tasks_parent      ON plan_tasks(parent_id);
CREATE INDEX IF NOT EXISTS idx_plan_tasks_sort        ON plan_tasks(plan_id, parent_id, sort_order);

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


-- ------------------------------------------------------------
-- 3. plan_task_dependencies 任务依赖（有向边：前置 → 后置）
--    应用层做环检测；唯一约束防止重复边
-- ------------------------------------------------------------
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

CREATE INDEX IF NOT EXISTS idx_plan_deps_plan          ON plan_task_dependencies(plan_id);
CREATE INDEX IF NOT EXISTS idx_plan_deps_pred          ON plan_task_dependencies(predecessor_id);
CREATE INDEX IF NOT EXISTS idx_plan_deps_succ          ON plan_task_dependencies(successor_id);

COMMENT ON TABLE  plan_task_dependencies IS '计划任务依赖关系（前置 → 后置）';
COMMENT ON COLUMN plan_task_dependencies.id             IS '主键';
COMMENT ON COLUMN plan_task_dependencies.plan_id        IS '所属计划 ID';
COMMENT ON COLUMN plan_task_dependencies.predecessor_id IS '前置任务 ID';
COMMENT ON COLUMN plan_task_dependencies.successor_id   IS '后置任务 ID';
COMMENT ON COLUMN plan_task_dependencies.dep_type       IS '依赖类型：FS 完成-开始 / SS 开始-开始 / FF 完成-完成 / SF 开始-完成';
COMMENT ON COLUMN plan_task_dependencies.lag_days       IS '滞后天数（可为负，表示提前）';
COMMENT ON COLUMN plan_task_dependencies.created_at     IS '创建时间';


-- ------------------------------------------------------------
-- 4. plan_task_assignees 任务资源分配
--    服务端需校验 user_id 属于 project_members
-- ------------------------------------------------------------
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

CREATE INDEX IF NOT EXISTS idx_plan_assignees_plan ON plan_task_assignees(plan_id);
CREATE INDEX IF NOT EXISTS idx_plan_assignees_user ON plan_task_assignees(user_id);

COMMENT ON TABLE  plan_task_assignees IS '计划任务资源分配';
COMMENT ON COLUMN plan_task_assignees.id             IS '主键';
COMMENT ON COLUMN plan_task_assignees.plan_id        IS '所属计划 ID';
COMMENT ON COLUMN plan_task_assignees.task_id        IS '任务 ID';
COMMENT ON COLUMN plan_task_assignees.user_id        IS '分配成员 ID（须属于项目成员）';
COMMENT ON COLUMN plan_task_assignees.allocation_pct IS '投入比例（0~100）';
COMMENT ON COLUMN plan_task_assignees.planned_hours  IS '计划工时';
COMMENT ON COLUMN plan_task_assignees.role           IS '在任务中的角色';
COMMENT ON COLUMN plan_task_assignees.created_at     IS '创建时间';


-- ------------------------------------------------------------
-- 5. plan_task_deliverables 里程碑交付物
--    已确认（D9）：仅名称/说明/排序，无截止日期、状态、文件字段
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS plan_task_deliverables (
  id          SERIAL PRIMARY KEY,
  plan_id     INTEGER NOT NULL REFERENCES project_plans(id) ON DELETE CASCADE,
  task_id     INTEGER NOT NULL REFERENCES plan_tasks(id) ON DELETE CASCADE,
  name        VARCHAR(200) NOT NULL,
  description TEXT,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  created_at  TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_plan_deliverables_task ON plan_task_deliverables(task_id);

COMMENT ON TABLE  plan_task_deliverables IS '里程碑交付物（仅名称/说明/排序）';
COMMENT ON COLUMN plan_task_deliverables.id          IS '主键';
COMMENT ON COLUMN plan_task_deliverables.plan_id     IS '所属计划 ID';
COMMENT ON COLUMN plan_task_deliverables.task_id     IS '所属任务 ID';
COMMENT ON COLUMN plan_task_deliverables.name        IS '交付物名称';
COMMENT ON COLUMN plan_task_deliverables.description IS '交付物说明';
COMMENT ON COLUMN plan_task_deliverables.sort_order  IS '排序值';
COMMENT ON COLUMN plan_task_deliverables.created_at  IS '创建时间';


-- ------------------------------------------------------------
-- 6. plan_task_links 任务链接（超链接 / 附件地址）
--    一期只存 URL，不做文件上传；应用层限制仅 http/https
-- ------------------------------------------------------------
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

CREATE INDEX IF NOT EXISTS idx_plan_links_task ON plan_task_links(task_id);

COMMENT ON TABLE  plan_task_links IS '计划任务链接（超链接 / 附件地址）';
COMMENT ON COLUMN plan_task_links.id         IS '主键';
COMMENT ON COLUMN plan_task_links.plan_id    IS '所属计划 ID';
COMMENT ON COLUMN plan_task_links.task_id    IS '所属任务 ID';
COMMENT ON COLUMN plan_task_links.title      IS '链接标题';
COMMENT ON COLUMN plan_task_links.url        IS '链接地址（仅允许 http/https）';
COMMENT ON COLUMN plan_task_links.link_type  IS '链接类型：hyperlink 超链接 / attachment 附件地址';
COMMENT ON COLUMN plan_task_links.sort_order IS '排序值';
COMMENT ON COLUMN plan_task_links.created_at IS '创建时间';


-- ------------------------------------------------------------
-- 7. plan_columns 列配置
--    user_id IS NULL 为计划级默认；user_id 非空为用户级覆盖
-- ------------------------------------------------------------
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

CREATE UNIQUE INDEX IF NOT EXISTS uq_plan_columns_default
  ON plan_columns(plan_id, column_key) WHERE user_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_plan_columns_user
  ON plan_columns(plan_id, user_id, column_key) WHERE user_id IS NOT NULL;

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


-- ------------------------------------------------------------
-- 8. plan_shares 免登录分享
--    token 唯一；密码存 bcrypt 哈希；含有效期与失败锁定
-- ------------------------------------------------------------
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

CREATE INDEX IF NOT EXISTS idx_plan_shares_plan ON plan_shares(plan_id);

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


-- ------------------------------------------------------------
-- 9. plan_ai_runs AI 运行记录（生成 / 质检）
--    用于审计、复现与排查 AI 输出问题
-- ------------------------------------------------------------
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


-- ------------------------------------------------------------
-- 10. plan_versions 计划版本快照
--     JSONB 全量快照 + 元数据；version_no 在计划内递增
-- ------------------------------------------------------------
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

CREATE INDEX IF NOT EXISTS idx_plan_versions_plan
  ON plan_versions(plan_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_plan_versions_auto
  ON plan_versions(plan_id, is_auto, created_at DESC);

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


-- ------------------------------------------------------------
-- 验证（执行后可逐条运行核对）
-- ------------------------------------------------------------

-- V1. 10 张表均已创建（应返回 10 行）：
-- SELECT table_name FROM information_schema.tables
-- WHERE table_schema = 'public' AND table_name IN (
--   'project_plans','plan_tasks','plan_task_dependencies','plan_task_assignees',
--   'plan_task_deliverables','plan_task_links','plan_columns','plan_versions',
--   'plan_shares','plan_ai_runs')
-- ORDER BY table_name;

-- V2. 索引清单（应包含 idx_plan_*、uq_plan_columns_*）：
-- SELECT indexname, tablename FROM pg_indexes
-- WHERE schemaname = 'public' AND (tablename LIKE 'plan_%' OR tablename = 'project_plans')
-- ORDER BY tablename, indexname;

-- V3. project_plans 一项目一计划唯一约束已就绪（应返回 1 行）：
-- SELECT conname FROM pg_constraint
-- WHERE conrelid = 'project_plans'::regclass AND contype = 'u';

-- V4. 字段注释已写入（以 project_plans 为例，应有 12 行）：
-- SELECT column_name, col_description('project_plans'::regclass, ordinal_position)
-- FROM information_schema.columns WHERE table_name = 'project_plans';


-- ------------------------------------------------------------
-- 回滚（默认注释，确认后再执行；按依赖逆序删除）
-- 警告：删除会丢失全部计划相关数据，执行前请先备份/导出。
-- ------------------------------------------------------------
-- DROP TABLE IF EXISTS plan_versions;
-- DROP TABLE IF EXISTS plan_ai_runs;
-- DROP TABLE IF EXISTS plan_shares;
-- DROP TABLE IF EXISTS plan_columns;
-- DROP TABLE IF EXISTS plan_task_links;
-- DROP TABLE IF EXISTS plan_task_deliverables;
-- DROP TABLE IF EXISTS plan_task_assignees;
-- DROP TABLE IF EXISTS plan_task_dependencies;
-- DROP TABLE IF EXISTS plan_tasks;
-- DROP TABLE IF EXISTS project_plans;
