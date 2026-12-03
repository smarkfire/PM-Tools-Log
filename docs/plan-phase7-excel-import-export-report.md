# 项目计划 · 阶段 7（Excel 导入/导出）前端实施与验证报告

> 日期：2026-12-03
> 范围：仅前端 `web/`；未修改 `server/`，未执行 Git 提交。
> 依据：`项目计划管理功能方案_20261202_1713.md` 第 8 节「阶段 7」。

## 1. 改动文件

| 文件 | 说明 |
|---|---|
| `web/src/components/plan/ImportWizard.vue` | 新增。三步导入向导：上传、预览校验、确认导入；含模板下载、错误清单定位、追加/覆盖二次确认。 |
| `web/src/views/plans/PlanEditor.vue` | 工具栏导出下拉统一为「导出 Excel + 甘特图」；新增「导入」入口；接入导入向导、导入后刷新与 409 统一处理。 |
| `web/src/api/index.ts` | 新增 `planApi.exportExcel / downloadImportTemplate / previewImport / applyImport`；新增带鉴权 Blob 下载与 `Content-Disposition` 文件名解析。 |
| `web/src/types/index.ts` | 新增导入相关类型：`PlanImportMode`、`PlanImportPreview`、`ParsedImportTask`、`PlanImportErrorItem`、`PlanImportApplyResult` 等。 |
| `docs/screenshots/plan-import-export/` | 新增。实测截图 11 张。 |

## 2. 交互清单

1. **导出下拉**：工具栏「导出」包含「导出 Excel」与甘特图当前视图/完整时间轴的 1x、2x 共 5 项；甘特图项在隐藏甘特图时禁用，Excel 始终可用。
2. **Export 下载**：Excel 通过独立 Axios 请求携带 Bearer Token 以 Blob 下载，文件名优先解析 `filename*=UTF-8''...`；后端返回 JSON 错误时提取 `message` 提示；成功提示实际文件名。
3. **导入入口**：`canEdit` 用户显示「导入」按钮；只读用户不渲染导入入口，保留导出入口。
4. **步骤 1 上传**：拖拽/点击选择 `.xlsx`；前端校验扩展名与 10MB；展示 5000 行 / 20 层限制、字段填写说明、模板下载入口、已选文件与大小。
5. **步骤 2 预览**：顶部统计（导入任务、新增、现有、错误、读取行数）；任务树表格展示 WBS、名称缩进、类型、起止、工期、前置任务、资源、交付物；错误清单表格展示行号、字段、原因，点击行或「定位」滚动并高亮对应任务行；存在错误时禁用「下一步：确认」。
6. **步骤 3 确认**：单选「追加 / 覆盖」，覆盖模式需勾选二次确认后按钮才可用；展示新增、删除、层级深度、版本号变化与预览有效期；提交使用 `previewToken + mode + confirm + baseVersion`。
7. **导入结果**：成功提示「新增 N 条 / 删除 M 条」，关闭向导并整体刷新计划、任务、依赖与版本号；关键路径由既有签名监听自动重算。
8. **过期/重启处理**：apply 返回 400（含「预览已过期 / 不存在 / 重新上传」）或 410 时，提示「预览已过期或服务已重启，请重新上传文件并预览」，重置到步骤 1 并清空文件。
9. **版本冲突**：apply 返回 409 时关闭向导并复用计划页既有 `promptConflict()` 刷新确认。
10. **设计约束**：复用现有设计令牌与 Element Plus，无新增依赖，未做移动端适配。

## 3. 验证结果

### 3.1 静态检查与构建

- `npx vue-tsc --noEmit`：本次改动文件（`PlanEditor.vue`、`ImportWizard.vue`、`api/index.ts`、`types/index.ts`）**0 错误**；仓库仍有既有错误（`LogList.vue`、`LogListV2.vue`、`WriteLogV2.vue`，与本次无关）。
- `npm run build`：通过（仅既有 chunk 体积告警）。

### 3.2 接口级实测（临时项目，验证后已删除）

共 30 项断言全部通过，覆盖：

| 场景 | 结果 |
|---|---|
| 模板下载 | 200；`Content-Disposition` 中文名正确；ExcelJS 可打开，含「项目计划」「字段说明」双 Sheet，表头正确 |
| 非法文件预览 | 200 + 5 条错误；行号/字段/原因齐全，覆盖 5 个不同行 |
| 合法文件预览 | 5 条任务、0 错误；统计新增 5；含资源、交付物、前置依赖 |
| 失效 previewToken | 400「预览已过期或不存在，请重新上传并预览」 |
| 追加导入 | 成功，新增 5、版本 +1；WBS 重算为 `1/1.1/1.2/2/2.1` |
| 导出 Excel | 200；文件名含项目名与日期；ExcelJS 可打开，包含导入任务；子任务名称缩进 = 1 |
| 覆盖预览 / 未确认 | 预览删除数 5；未传 `confirm` 返回 400「覆盖导入需二次确认」 |
| 覆盖导入 | 成功，新增 5、删除 5；任务数仍为 5 |
| 版本冲突 | 旧 `baseVersion` 返回 409「计划已被他人更新，请刷新后重试」 |
| 只读权限 | 可导出、可下载模板；预览与 apply 均返回 403 |
| 非法扩展名 | 400「仅支持 .xlsx 文件」 |

### 3.3 UI 实测（Playwright + 浏览器代理，端口 5199）

| 场景 | 结果 |
|---|---|
| 工具栏导出/导入渲染 | 通过；截图 `01-editor-toolbar.png` |
| 导出下拉 | 通过；截图 `02-export-dropdown.png` |
| 导出 Excel 下载 | 通过；下载文件名 `项目计划_…_20261203.xlsx`，ExcelJS 可打开 |
| 导入步骤 1 | 通过；模板下载可用，限制与说明完整；截图 `03-import-upload.png` |
| 错误预览拦截 | 通过；错误表格 5 行，「下一步：确认」禁用；截图 `04-import-preview-errors.png` |
| 合法预览 | 通过；统计 5/5/0/0/5，任务树与缩进正常；截图 `05-import-preview.png` |
| 覆盖二次确认 | 通过；未勾选时「开始导入」禁用；截图 `06-import-confirm-overwrite.png` |
| 追加 / 覆盖提交 | 通过；浏览器代理执行两次导入均成功，版本 v6→v7（追加）→v8（覆盖），覆盖后任务被替换而非重复；截图 `10-import-append-success.jpg`、`11-import-overwrite-success.jpg` |
| 只读用户 | 通过；导出可见、导入入口不渲染、显示「只读」标识；截图 `09-readonly-toolbar.png` |
| 数据清理 | 临时项目已删除；演示项目 `大模型项目`、`智慧园区平台` 未改动 |

### 3.4 截图

`docs/screenshots/plan-import-export/`：

- `01-editor-toolbar.png` 编辑器工具栏
- `02-export-dropdown.png` 导出下拉
- `03-import-upload.png` 导入上传步骤
- `04-import-preview-errors.png` 错误清单与拦截
- `05-import-preview.png` 合法预览与任务树
- `06-import-confirm-overwrite.png` 覆盖确认与二次勾选
- `07-import-confirm-append.png` 追加确认
- `08-import-applied-append.png` 追加导入后计划
- `09-readonly-toolbar.png` 只读工具栏
- `10-import-append-success.jpg` 追加导入成功
- `11-import-overwrite-success.jpg` 覆盖导入成功

## 4. 未完成项与已知限制

1. **UI 追加/覆盖实测使用的是导入模板文件（4 条示例任务）**，因此最终任务数为 4、版本为 v8；5 条任务文件的追加/覆盖计数由接口级测试覆盖（均通过）。
2. **previewToken 自然过期未等待验证**（TTL 内无法快速触发）；已通过伪造 token 验证「过期/不存在」分支与 UI 重置行为。当前后端该场景返回 400，前端同时兼容 409/410。
3. **预览统计无「更新」语义**：后端只返回新增/现有/删除，未定义按任务更新，UI 以「导入任务 / 新增 / 现有 / 错误 / 读取行数」展示。
4. **导出样式以服务端为准**：前端只负责下载与文件名解析，不额外处理层级/颜色等样式。
5. **本地测试环境端口**：项目前端实际运行在 5199（5173 被其他项目占用），不影响代码与构建。
6. 全程未修改 `server/`、未提交 Git。
