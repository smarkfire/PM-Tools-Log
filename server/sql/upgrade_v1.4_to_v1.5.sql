-- ============================================================
-- MateLog 脉络 数据库升级脚本：v1.4.x → v1.5.0
-- 生成日期：2026-11-09
--
-- 内容清单：
--   1. reports.group_id 外键补 ON DELETE SET NULL
--      （小组被删除时，对应的小组报告降级为整项目报告，而不是删除失败或残留脏引用）
--
-- 说明：
--   - 本脚本不新增列、不改表结构语义，仅重建外键约束
--   - 幂等：可重复执行；先 DROP IF EXISTS 再 ADD
--   - reports.group_id 列本身在 v1.2→v1.3 脚本中已新增，此处仅兜底 ADD COLUMN IF NOT EXISTS
--   - 部署顺序：先执行本脚本，再部署 v1.5.0 代码（initDb 的建表语句已同步该外键行为，
--     新库无需执行；只有历史库需要手工执行本脚本修正约束）
-- ------------------------------------------------------------

-- ------------------------------------------------------------
-- 1. 兜底：确保 group_id 列存在（历史库若已存在则跳过）
-- ------------------------------------------------------------
ALTER TABLE reports ADD COLUMN IF NOT EXISTS group_id INTEGER;

-- ------------------------------------------------------------
-- 2. 重建外键约束：ON DELETE SET NULL
--    旧约束默认 NO ACTION（删除有报告的小组会被拒绝）
-- ------------------------------------------------------------
ALTER TABLE reports DROP CONSTRAINT IF EXISTS reports_group_id_fkey;

ALTER TABLE reports
  ADD CONSTRAINT reports_group_id_fkey
  FOREIGN KEY (group_id) REFERENCES project_groups(id) ON DELETE SET NULL;

-- ------------------------------------------------------------
-- 3. 执行后验证
-- ------------------------------------------------------------
-- 3.1 外键行为应为 SET NULL（confdeltype = 'n' 即 SET NULL；'a' 为 NO ACTION）
-- SELECT conname, confdeltype FROM pg_constraint
-- WHERE conrelid = 'reports'::regclass AND conname = 'reports_group_id_fkey';
--
-- 3.2 不应存在指向已删除小组的脏报告（应为 0 行）：
-- SELECT r.id FROM reports r
-- LEFT JOIN project_groups g ON g.id = r.group_id
-- WHERE r.group_id IS NOT NULL AND g.id IS NULL;
