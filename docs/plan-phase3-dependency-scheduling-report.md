# 项目计划 · 阶段 3（依赖关系与自动排期）后端实施与验证报告

> 日期：2026-12-02
> 范围：仅后端 `server/`；未修改前端、未修改表结构、未执行 Git 提交。
> 依据：`项目计划管理功能方案_20261202_1713.md` 第 8 节「阶段 3」。

## 1. 交付内容

| 文件 | 说明 |
|---|---|
| `server/src/services/planSchedule.service.ts` | 新增。工作日历 + 自动排期引擎（纯函数，便于验证） |
| `server/src/services/plan.service.ts` | 新增依赖 CRUD、事务加锁、乐观锁、排期结果落库；`updatePlan` 支持日历 |
| `server/src/controllers/plan.controller.ts` | 新增 4 个依赖接口控制器；`PUT plan` 增加 calendar 校验 |
| `server/src/routes/index.ts` | 注册依赖路由 |
| `server/src/types/index.ts` | 依赖/日历入参类型 |

未改动：数据库表结构与迁移脚本、前端代码。

## 2. 接口清单

| 方法 | 路径 | 权限 | 说明 |
|---|---|---|---|
| GET | `/api/projects/:projectId/plan/dependencies` | 项目可见 `canAccessProject` | 返回 `{ version, dependencies[] }` |
| POST | `/api/projects/:projectId/plan/dependencies` | 计划编辑 `canEditProjectPlan` | 新增依赖，入参含 `baseVersion` |
| PUT | `/api/projects/:projectId/plan/dependencies/:dependencyId` | 计划编辑 | 修改 `depType` / `lagDays` |
| DELETE | `/api/projects/:projectId/plan/dependencies/:dependencyId` | 计划编辑 | 删除依赖；`baseVersion` 支持 body 或 query |
| PUT | `/api/projects/:projectId/plan` | 计划编辑 | 扩展 `calendar` 字段用于更新工作日历 |

### 2.1 POST 入参 / 出参

```json
// 入参
{ "predecessorId": 101, "successorId": 102, "depType": "FS", "lagDays": 2, "baseVersion": 12 }
```

```json
// 出参 data
{
  "version": 13,
  "dependency": { "id": 9, "predecessorId": 101, "successorId": 102, "depType": "FS", "lagDays": 2 },
  "affectedTasks": [ { "id": 102, "startDate": "2026-04-03", "endDate": "2026-04-07" } ],
  "warnings": [],
  "projectStartDate": "2026-03-02",
  "projectEndDate": "2026-04-10"
}
```

`PUT` / `DELETE` 同样返回 `{ version, dependency | deletedDependencyId, affectedTasks, warnings, projectStartDate, projectEndDate }`。

### 2.2 校验与错误码

| 场景 | HTTP | 说明 |
|---|---|---|
| 缺少/非法 `baseVersion`、参数类型错误、`lagDays` 非整数 | 400 | 沿用 `fail(message)` |
| 前后置任务不属于同一计划 / 任务不存在 | 400 | 同一计划内校验 |
| 自环（`predecessorId === successorId`） | 400 | 禁止任务依赖自身 |
| 重复依赖（同一 pred → succ） | 409 | 提示「该前置/后置依赖已存在」 |
| 成环 | 409 | 返回 `data.cycle`（如 `[102,101,102]`）与环路径文本 |
| 版本冲突 | 409 | 返回 `data.version` 最新版本号 |
| 依赖不存在 | 404 | |

`lagDays`：整数，允许正/负，限制 `-365 ~ 365`。
`depType`：`FS` / `SS` / `FF` / `SF`，缺省 `FS`。

### 2.3 工作日历更新

`PUT /api/projects/:projectId/plan` 新增可选字段：

```json
{ "baseVersion": 12, "calendar": { "workdays": [1,2,3,4,5], "holidays": ["2026-04-06"] } }
```

`calendar` 与现有日历按字段合并后归一化；`workdays` 取值 1~7（1=周一），`holidays` 为 `YYYY-MM-DD`。

## 3. 日期算法说明

### 3.1 含首尾规则

- 天级粒度，`DATE`（`YYYY-MM-DD`）。
- 工期 `durationDays` 为**含首尾的工作日数量**：
  - `duration=1`：开始当天结束；
  - `duration=5`：开始日起连续第 5 个工作日结束。
- 正推：`end = start + (duration - 1)` 个工作日；反推：`start = end - (duration - 1)` 个工作日。
- 里程碑 `duration=0`，开始=结束。

### 3.2 工作日历

- 默认 `workdays=[1,2,3,4,5]`（周一至周五）。
- `holidays` 中的日期即使落在工作日也跳过。
- 所有工作日偏移、工期换算、汇总任务工期统计统一使用同一日历。
- 日期落点若为非工作日，向**后**对齐到最近工作日（结束日期约束同样向后对齐后反推开始）。

### 3.3 四种依赖类型（后置任务约束）

设前置任务开始 `PS`、结束 `PE`，延隔 `lag`（按工作日计）：

| 类型 | 约束 |
|---|---|
| FS | 后置开始 ≥ `PE + 1 个工作日 + lag` |
| SS | 后置开始 ≥ `PS + lag` |
| FF | 后置结束 ≥ `PE + lag` |
| SF | 后置结束 ≥ `PS + lag` |

- 只有开始约束：按工期正推结束；
- 只有结束约束：按工期反推开始；
- 同时存在：取满足全部约束的最早可行开始，再按工期推结束。
- 里程碑按 `duration=0` 处理。

### 3.4 自动 / 手动 / 汇总

- 自动任务（`schedule_mode='auto'`）：按依赖拓扑序（Kahn）前向推算，并落库。
- 手动任务（`schedule_mode='manual'`）：日期不改写；违反依赖时返回 `manual_dependency_conflict` 告警。
- 前置任务缺日期：跳过该依赖推算，返回 `predecessor_missing_dates` 告警。
- 汇总任务（`task_type='summary'` 或有子任务）：开始=子任务最早开始，结束=子任务最晚结束，工期=含首尾工作日数。
- 根任务日期汇总为 `projectStartDate` / `projectEndDate` 随写操作返回（不强行覆盖计划起止）。
- 依赖图若存在历史环：返回 `dependency_cycle` 告警，环上任务不参与本次推算。

### 3.5 并发与事务

- 所有依赖写操作携带 `baseVersion`。
- 事务内 `SELECT ... FOR UPDATE` 锁计划行，校验版本；写入依赖后整体重排，再 `version + 1`。
- 版本不一致返回 409 与最新版本号。

## 4. 验证用例与结果

### 4.1 类型检查

```bash
cd server
npx tsc --noEmit
```

结果：通过（退出码 0）。

### 4.2 排期引擎用例（纯函数，临时脚本，已删除）

| 用例 | 期望 | 结果 |
|---|---|---|
| 含首尾 + 节假日：3/2 起 duration=5，3/5 节假日 | 结束 3/9 | PASS |
| `countWorkdays(3/2 ~ 3/9)` 跳过 3/5 | 5 | PASS |
| FS lag=0（前置 3/2~3/6，后置 duration=3） | 3/9 ~ 3/11 | PASS |
| FS lag=2 | 3/11 ~ 3/13 | PASS |
| SS lag=1 | 3/3 ~ 3/6（工期跨 3/5 节假日） | PASS |
| FF lag=0 | 3/3 ~ 3/6 | PASS |
| FF lag=-1 | 3/2 ~ 3/4 | PASS |
| SF lag=0 | 2/26 ~ 3/2 | PASS |
| 手动任务 + 违反 FS | 日期不变且产生 `manual_dependency_conflict` | PASS |
| 汇总任务 | 开始=子任务最早、结束=最晚、工期含首尾 | PASS |
| 项目开始/结束汇总 | 根任务最早/最晚 | PASS |

### 4.3 接口集成用例（本地 `matelog_verify` 库，临时项目，已清理）

| 用例 | 期望 | 结果 |
|---|---|---|
| GET 依赖列表 | 200，初始为空 | PASS |
| POST FS + lag=2 | 200，后置日期 3/11~3/13 | PASS |
| 重复依赖 | 409 | PASS |
| 自环 | 400 | PASS |
| 成环 | 409 且返回 `data.cycle` | PASS |
| 过期 `baseVersion` | 409 且返回最新版本 | PASS |
| 手动任务被依赖 | 日期不变 + 冲突告警 | PASS |
| PUT plan 配置节假日 2026-04-06 | 200 | PASS |
| 节假日 FS：前置 4/3 结束 | 后置 4/7 ~ 4/8 | PASS |
| PUT 依赖 lag 2→0 | 后置回退到 3/9~3/11 | PASS |
| 汇总任务 | 3/9 ~ 3/16，工期 6 | PASS |
| DELETE 依赖 | 200，返回 `affectedTasks` | PASS |
| GET 依赖列表 | 剩余依赖数量正确 | PASS |
| 清理测试项目 | projects/plans/tasks/deps 均为 0 | PASS |

全部用例通过；测试项目 `__PLAN_PHASE3_TEST__` 已删除，复查残留计数均为 0。

## 5. 说明与边界

- 未持久化「任务基线日期」：删除最后一条前置依赖后，自动任务保留当前日期；若仍有其他依赖约束，则回到剩余约束的最早可行日期。
- `PUT plan` 更新日历不触发全量重排，任务日期在下次依赖写操作或任务编辑时按新日历重算。
- `projectStartDate` / `projectEndDate` 仅随响应汇总返回，计划起止仍通过 `PUT plan` 维护。
