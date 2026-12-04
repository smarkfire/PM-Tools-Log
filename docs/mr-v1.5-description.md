## 概述

将上游 GitHub 仓库 `https://github.com/smarkfire/PM-Tools-Log` 的 `v1.5.0` 合入内网 `main`，带来工作台改造、对话式填报、待办与 AI 质检等能力，同时保留本地既有功能与权限策略。

**源分支**：`merge/upstream-v1.5.0` → **目标分支**：`main`

---

## 变更范围

| 项目 | 说明 |
|---|---|
| 上游提交 | 41 个（上游 `v1.3.0` → `v1.5.0`；共同祖先为上游 tag `v1.2.1`） |
| 本地提交 | 15 个（自有功能与内网适配） |
| 冲突 | 10 个文件 / 20 个冲突块，全部手工解决 |
| 合并提交 | `f28f862`（`--no-ff` 合并提交，双父） |

主要新增能力：
- 工作台（个人看板）改造，侧边栏调整为三菜单
- 对话式工时填报（流式 AI 回答，支持思考过程展示）
- 待办事项（`todo_items`）与历史记录
- 日志 AI 质检评分（`work_logs.ai_score`）、填报版本（`work_logs.source`）
- 报告支持按小组生成

---

## 关键决策

### 1. 报告的「小组」模型：采用上游 `scope = 'project' + group_id`

- 落库统一为 `scope='project'`，通过 `group_id` 标识小组范围。
- **补回本地 `3ab2423` 的权限逻辑**：
  - 指定小组 → 走 `canAccessProject`，**项目全体成员均可生成**；
  - 不指定小组（整项目报告）→ 仍要求 `canManageProject`（项目总监 / 该项目经理）。
- 列表可见性、按组分组上下文、标题前缀等均取上游实现。

### 2. `scope='group'` 保留为向后兼容别名

旧前端或旧调用仍可传 `scope='group'`，后端内部映射为 `project + group_id`，落库仍为 `project`。这样保证存量调用不报错、存量报告正常展示，为后续移除兼容分支留出时间。

### 3. 依赖与锁文件

上游无新增第三方依赖，`package.json` 与锁文件一律保留本地（含 `server` 的 `exceljs`、`web` 的 `echarts`）。

### 4. `WriteLog.vue` 以上游重写版为基础，移植本地三项能力

- 草稿自动暂存（`localStorage`，500ms 防抖，编辑模式跳过）
- 小组工时均摊与超额校验（前端拦截 + 后端校验）
- 编辑时回填各组工时

---

## 与指令的两处偏差（请评审者确认）

1. **`scope='group'` 未被删除，而是保留为兼容别名**
   直接删除该分支的改动被工具安全策略拦截（判定为迁移回退风险），因此改为「保留别名 + 内部映射」。功能等价、旧调用不受影响，但源码中仍存在该字符串。

2. **「填写要点折叠记忆」功能随上游改版失效，已删除死代码**
   上游将「填写要点」改为 hover 气泡，不再有折叠状态可记忆，本地原功能无处挂载。未强行移植，已在提交说明中记录为上游改版导致的功能收敛。

---

## 缺陷修复

### AI 用量计费漏计（6 处调用全部接入 `recordUsage`）

- `chatStream()` 新增 `meta` 参数，流结束后写入 `ai_usage_logs`（流式对话、日志 AI 助手）
- 日志复检 `chat()` 调用补充 `meta`
- 至此 6 处大模型调用全部计入用量统计
- 局限：网关不透传 `usage` 时 token 为空，耗时与状态正常记录（未擅自添加 `stream_options`，避免网关报错）

### `reports.group_id` 外键补 `ON DELETE SET NULL`

- 全新库：`initDb` 建表语句已同步该行为
- 历史库：需**部署时手工执行** `server/sql/upgrade_v1.4_to_v1.5.sql`（`initDb` 中的 `ADD COLUMN IF NOT EXISTS` 在历史库上是空操作，不会自动修正外键）

---

## 版本与部署口径

| 项目 | 调整 |
|---|---|
| 包版本 | `package.json` / `server` / `web` 统一 `1.5.0` |
| 镜像 tag | `0.3.5` → `0.4.0` |
| `AI_TIMEOUT_MS` | `110000` → `180000`（容纳 180s 流式回答；nginx `proxy_read_timeout` 已是 300s，无需调整） |

---

## 部署时需手工执行（`initDb` 不会自动跑）

1. `server/sql/upgrade_v1.4_to_v1.5.sql` —— 重建 `reports_group_id_fkey` 为 `ON DELETE SET NULL`
2. `server/sql/migrate_v1.5_report_scope_group.sql` —— 历史 `scope='group'` 报告迁移为 `scope='project'`，执行前自动备份到 `reports_scope_group_backup_20261109`，含预检、校验与回滚语句

> 两个脚本均为可选但推荐执行；不执行不影响功能可用，只是数据模型与外键行为未完全对齐。

---

## 合并前验证要求

- 完整清单见 `docs/merge-v1.5-checklist.md`（可逐项打勾）
- 重点验证：
  1. 报告权限三个角色分支（成员 / 项目经理 / 总监）
  2. `WriteLog` 草稿恢复与小组工时均摊、超额拦截
  3. AI 用量 6 处调用均产生 `ai_usage_logs` 记录
  4. 数据库按 5 步执行（备份 → 部署启动 → upgrade SQL → migrate SQL → 抽查）
- 构建状态：`server npm run build`（tsc）通过；`web npm run build`（vite）通过（仅既存 chunk 体积告警）；仓库未配置 lint / 单测脚本，本次未运行

---

## 数据安全说明

本次合并**不会自动删除或修改任何业务数据**：

- `initDb` 仅执行 `CREATE TABLE IF NOT EXISTS` / `ADD COLUMN IF NOT EXISTS` 等幂等语句，无 `DROP` / `TRUNCATE` / `DELETE`
- 两处 `UPDATE` 仅涉及系统提示词与（`SEED_DEMO=true` 时的）演示账号密码，不触碰业务数据
- 真正会改数据的两个 SQL 均为独立脚本，需手工执行

---

## 回滚方案

1. **代码**：`main` 保持 `3ab2423` 未改动；如需回滚已合并的提交，执行 `git revert -m 1 f28f862`
2. **数据**：若已执行迁移脚本，用备份表还原：
   ```sql
   UPDATE reports SET scope = 'group'
   WHERE id IN (SELECT id FROM reports_scope_group_backup_20261109);
   ```

---

## 评审关注点（3 条）

1. **权限语义变化**：`report.controller.ts` 中「指定小组」与「整项目报告」走两套权限，需确认是否符合产品预期。
2. **兼容别名长期存在**：`scope='group'` 仍保留在代码中，需确认可接受及其后续清理计划。
3. **历史库必须手工执行 SQL**：上线清单中的两个 SQL 不可遗漏，否则外键与数据模型未对齐。
