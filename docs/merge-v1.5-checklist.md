# v1.5.0 合并验证清单

> 用途：在测试环境逐项打勾，确认通过后再合并 MR。
> 生成日期：2026-11-10
> 适用分支：`merge/upstream-v1.5.0` → `main`

---

## 一、合并基线与回滚点

| 项目 | 值 |
|---|---|
| 本地仓库 | `E:\ProjectCode\IDEA\CEIC-PM-Tools-Log\PM-Tools-Log` |
| `origin` 地址 | `https://paas-devops.ceic.com/ceit/CE-COALCHEMLLM/PM-Tools-Log.git`（GitLab 内网自建） |
| `origin` 可达性 | 已验证可达（`git ls-remote origin` 正常返回） |
| 远程 `main` 基线 | `3ab24234c3fb4d633ace05b183b761c7cb61568d`（推送前远程仅此一个分支，10-28 后无新提交） |
| 合并分支 | `merge/upstream-v1.5.0` |
| 合并提交 | `f28f8624eb9917913ee61920ca939d9334300e6a`（双父：`3ab2423` + `b00aa36`） |
| 保护 tag | `backup/pre-merge-2026-11-09`（annotated，指向 `3ab2423`） |
| 备份分支 | `backup/main-20261109`（指向 `3ab2423`） |
| 上游来源 | `https://github.com/smarkfire/PM-Tools-Log` 标签 `v1.5.0`（`upstream/main` = `b00aa36`） |

---

## 二、10 个冲突文件解决要点

- [ ] `package.json` —— 依赖保留本地，版本统一 `1.5.0`
- [ ] `server/package.json` —— 保留本地 `exceljs ^4.4.0`，版本 `1.5.0`
- [ ] `web/package.json` —— 保留本地 `echarts ^6.1.0`，版本 `1.5.0`
- [ ] `server/src/scripts/initDb.ts` —— `reports.group_id` 取上游 `ON DELETE SET NULL`；保留本地 `ai_usage_logs` 建表与老库幂等 `ADD COLUMN` 兜底
- [ ] `web/src/api/index.ts` —— 注释取上游（项目报告可指定小组）
- [ ] `web/src/types/index.ts` —— 类型注释取上游
- [ ] `server/src/controllers/log.controller.ts` —— 以本地 `buildLogListConditions` 为骨架，并入上游 `source` 过滤
- [ ] `server/src/controllers/report.controller.ts` —— 采用上游 `scope='project' + group_id`，补回本地 `3ab2423` 的「项目全体成员可生成小组报告」权限（`canAccessProject`）；整项目报告仍要求 `canManageProject`
- [ ] `web/src/views/logs/WriteLog.vue` —— 以上游重写版为基础，移植草稿自动暂存、小组工时均摊与超额校验、编辑回填各组工时
- [ ] `web/src/views/reports/ReportList.vue` —— 同时保留本地「小组报告」入口与上游「项目 + 可选小组」下拉；生成时按小组反查项目后统一提交 `projectId + groupId`

---

## 三、功能验证（测试环境）

- [ ] **1. 报告权限分支**
  - [ ] 普通项目成员 + 指定小组 → 允许生成
  - [ ] 普通项目成员 + 不指定小组（整项目报告）→ 返回 403
  - [ ] 项目经理 / 总监 → 两种均可生成
  - [ ] 无权限用户 → 403 且提示文案正确
  - [ ] 非本项目的组 ID → 被拒绝

- [ ] **2. `WriteLog` 草稿自动暂存**
  - [ ] 填写内容后不提交、刷新页面 → 提示「已恢复上次未保存的草稿」并还原字段
  - [ ] 提交成功后草稿被清除
  - [ ] 编辑已有日志时不写入草稿

- [ ] **3. `WriteLog` 小组工时均摊**
  - [ ] 勾选多个小组 → 工时自动均摊（保留 1 位小数）
  - [ ] 手改某组工时 → 合计实时更新
  - [ ] 合计超过总工时 → 标红并拦截保存
  - [ ] 编辑已有日志 → 各小组工时正确回填

- [ ] **4. AI 用量计费（6 处调用）**
  - [ ] AI 对话流式回答（`chatStream` → `chat`）新增一条 `ai_usage_logs`
  - [ ] 日志 AI 助手流式（`chatStream` → `log_optimize`）新增一条
  - [ ] 日志复检（`chat` → `log_optimize`）新增一条
  - [ ] 周报/月报生成（`report`）新增一条
  - [ ] 其余两处 `chat()` 调用均新增记录
  - [ ] 记录包含：用户、功能、模型、耗时、状态（token 可能为空，取决于网关是否透传 `usage`）

---

## 四、数据库验证（严格按顺序，生产库务必先备份）

- [ ] **步骤 1：备份生产库**
  - [ ] 部署前完成全库备份，并记录备份文件位置与时间
  - [ ] 确认可恢复（建议在独立库做一次恢复演练）

- [ ] **步骤 2：部署 v1.5.0 代码并启动，确认 `initDb` 正常完成**
  - [ ] 启动日志出现「数据库初始化成功」
  - [ ] `initDb` 只执行 `CREATE TABLE IF NOT EXISTS` / `ADD COLUMN IF NOT EXISTS` 等幂等语句，不改动业务数据
  - [ ] 抽查 `work_logs`、`reports`、`users`、`projects` 行数与部署前一致

- [ ] **步骤 3：手工执行 `server/sql/upgrade_v1.4_to_v1.5.sql`**
  ```sql
  ALTER TABLE reports ADD COLUMN IF NOT EXISTS group_id INTEGER;
  ALTER TABLE reports DROP CONSTRAINT IF EXISTS reports_group_id_fkey;
  ALTER TABLE reports
    ADD CONSTRAINT reports_group_id_fkey
    FOREIGN KEY (group_id) REFERENCES project_groups(id) ON DELETE SET NULL;
  ```
  - [ ] 执行成功，无报错
  - [ ] 校验外键行为（`confdeltype` 应为 `n` 即 SET NULL）：
    ```sql
    SELECT conname, confdeltype FROM pg_constraint
    WHERE conrelid = 'reports'::regclass AND conname = 'reports_group_id_fkey';
    ```
  - [ ] 校验无脏引用（应为 0 行）：
    ```sql
    SELECT r.id FROM reports r
    LEFT JOIN project_groups g ON g.id = r.group_id
    WHERE r.group_id IS NOT NULL AND g.id IS NULL;
    ```

- [ ] **步骤 4：手工执行 `server/sql/migrate_v1.5_report_scope_group.sql`**
  - [ ] 先跑「步骤 1 预检」，确认待迁移条数与异常行：
    ```sql
    SELECT COUNT(*) AS total,
           COUNT(*) FILTER (WHERE project_id IS NULL) AS missing_project,
           COUNT(*) FILTER (WHERE group_id IS NULL)   AS missing_group
    FROM reports WHERE scope = 'group';
    ```
  - [ ] 若 `missing_project` / `missing_group` 不为 0，先人工确认这些行再决定是否继续
  - [ ] 执行备份（自动创建备份表 `reports_scope_group_backup_20261109`）：
    ```sql
    CREATE TABLE IF NOT EXISTS reports_scope_group_backup_20261109 AS
    SELECT * FROM reports WHERE scope = 'group';
    ```
  - [ ] 确认备份表条数 = 预检 `total`
    ```sql
    SELECT COUNT(*) FROM reports_scope_group_backup_20261109;
    ```
  - [ ] 执行迁移：
    ```sql
    UPDATE reports
    SET scope = 'project'
    WHERE scope = 'group'
      AND project_id IS NOT NULL
      AND group_id IS NOT NULL;
    ```
  - [ ] 校验已无遗留（应为 0）：
    ```sql
    SELECT COUNT(*) FROM reports
    WHERE scope = 'group' AND project_id IS NOT NULL AND group_id IS NOT NULL;
    ```

- [ ] **步骤 5：迁移后功能抽查**
  - [ ] 历史小组报告在「项目报告」列表中仍可见（`group_id` 非空的报告对项目成员可见）
  - [ ] 报告内容、标题、周期、小组归属显示正常
  - [ ] 删除某个小组后，其报告降级为整项目报告而非报错（外键 `SET NULL` 生效）

> 说明：不执行步骤 3、4 也不影响功能可用（后端保留了 `scope='group'` 兼容别名），只是数据模型与外键行为未完全对齐，建议按计划执行。

---

## 五、回滚预案

- [ ] **代码回滚**：在 `main` 上执行 `git revert -m 1 f28f862`（当前 `main` 未被改动，也可直接保持在 `3ab2423`）
- [ ] **数据回滚**：若已执行迁移脚本，用备份表还原 `scope`：
  ```sql
  UPDATE reports SET scope = 'group'
  WHERE id IN (SELECT id FROM reports_scope_group_backup_20261109);
  ```

---

## 六、未解决风险（6 条）

1. **前端无静态类型校验**：`web` 仅有 `vite build`（esbuild 转译，不做 `.vue` 类型检查）。`ReportList.vue` 本次改动量较大，建议后续补 `vue-tsc --noEmit`。
2. **报告入口并存**：`ReportList.vue` 同时保留「小组报告」与「项目 + 小组」两条入口（有意兼容两种使用习惯），后续可考虑收敛为一种。
3. **老库外键依赖手工 SQL**：`initDb` 第 724 行的旧 `ADD COLUMN`（无 `ON DELETE`）在历史库上是空操作，必须手工执行 `upgrade_v1.4_to_v1.5.sql` 才生效；全新库无此问题。
4. **流式调用 token 可能为空**：若 AI 网关不透传 `usage`，`ai_usage_logs` 的 token 维度为空（耗时与状态正常记录）；未擅自添加 `stream_options` 以免网关报错。
5. **`scope='group'` 兼容分支仍在**：待历史数据迁移完成、旧前端下线后可清理。
6. **未做全链路联调**：本次仅完成编译级验证（server `tsc`、web `vite build`），`report` 权限分支、`WriteLog` 草稿/均摊、AI 计费均需在测试环境按本清单点验。
