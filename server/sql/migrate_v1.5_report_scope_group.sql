-- ============================================================
-- MateLog 脉络 数据迁移脚本：reports.scope='group' → 'project' + group_id
-- 生成日期：2026-11-09
-- 背景：
--   v1.5.0 起"小组报告"统一采用上游模型——落库为 scope='project' 且带 group_id，
--   不再写入 scope='group'。v1.5.0 后端仍保留 scope='group' 作为向后兼容别名
--   （内部映射为 project + group_id），因此本脚本不执行也不会导致旧报告不可见，
--   但执行后数据模型才完全对齐，便于统计与后续版本移除兼容分支。
--
-- ⚠️ 需在部署时手工执行（initDb 不会自动跑本脚本）
-- 特性：可重复执行；执行前自动备份旧数据到 reports_scope_group_backup_20261109
-- 用法：先执行"步骤 1 预检"，确认条数；再整体执行步骤 2~4
-- ============================================================

-- ------------------------------------------------------------
-- 步骤 1：预检（只查询，不改数据）
-- ------------------------------------------------------------
-- 1.1 待迁移条数（本地旧数据均为 group 报告，project_id 与 group_id 都应非空）
-- SELECT COUNT(*) AS total,
--        COUNT(*) FILTER (WHERE project_id IS NULL) AS missing_project,
--        COUNT(*) FILTER (WHERE group_id IS NULL)   AS missing_group
-- FROM reports WHERE scope = 'group';
--
-- 1.2 列出不可自动迁移的异常数据（应尽量为 0 行；若非 0，需人工确认后再决定处理方式）
-- SELECT id, scope, user_id, project_id, group_id, period_start, period_end
-- FROM reports WHERE scope = 'group' AND (project_id IS NULL OR group_id IS NULL);

-- ------------------------------------------------------------
-- 步骤 2：备份（只备份 scope='group' 的行；表已存在则跳过）
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS reports_scope_group_backup_20261109 AS
SELECT * FROM reports WHERE scope = 'group';

-- ------------------------------------------------------------
-- 步骤 3：迁移（仅迁移字段齐全的行；异常行保持原样，由人工处理）
-- ------------------------------------------------------------
UPDATE reports
SET scope = 'project'
WHERE scope = 'group'
  AND project_id IS NOT NULL
  AND group_id IS NOT NULL;

-- ------------------------------------------------------------
-- 步骤 4：验证
-- ------------------------------------------------------------
-- 4.1 应返回 0（字段齐全的旧数据已全部迁移）
-- SELECT COUNT(*) FROM reports
-- WHERE scope = 'group' AND project_id IS NOT NULL AND group_id IS NOT NULL;
--
-- 4.2 小组成员应可在"项目报告"列表中看到这些报告（group_id 非空即可见，见 listReports 可见性规则）
-- SELECT id, scope, project_id, group_id, period_start, period_end
-- FROM reports WHERE group_id IS NOT NULL ORDER BY id DESC LIMIT 20;
--
-- 4.3 备份表条数应与步骤 1.1 的 total 一致
-- SELECT COUNT(*) FROM reports_scope_group_backup_20261109;

-- ------------------------------------------------------------
-- 回滚（仅在确认迁移有误时执行）
-- ------------------------------------------------------------
-- UPDATE reports SET scope = 'group'
-- WHERE id IN (SELECT id FROM reports_scope_group_backup_20261109);
