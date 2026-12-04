/**
 * 路由注册（所有异步控制器使用 asyncHandler 包装，确保异常进入错误中间件）
 */
import { Router } from 'express';
import { authMiddleware } from '../middleware/auth';
import { asyncHandler } from '../middleware/asyncHandler';
import * as authController from '../controllers/auth.controller';
import * as userController from '../controllers/user.controller';
import * as projectController from '../controllers/project.controller';
import * as logController from '../controllers/log.controller';
import * as reportController from '../controllers/report.controller';
import * as promptController from '../controllers/prompt.controller';
import * as chatController from '../controllers/chat.controller';
import * as todoController from '../controllers/todo.controller';
import * as planController from '../controllers/plan.controller';
import * as planAiController from '../controllers/planAi.controller';
import * as planShareController from '../controllers/planShare.controller';

const router = Router();
const wrap = asyncHandler;

// ==================== 认证 ====================
router.post('/auth/register', wrap(authController.register));
router.post('/auth/login', wrap(authController.login));
router.get('/auth/me', authMiddleware, wrap(authController.me));
router.put('/auth/profile', authMiddleware, wrap(authController.updateProfile));
router.put('/auth/password', authMiddleware, wrap(authController.changePassword));

// ==================== 用户管理 ====================
router.get('/users', authMiddleware, wrap(userController.listUsers));
router.post('/users', authMiddleware, wrap(userController.createUser));
router.put('/users/:id/role', authMiddleware, wrap(userController.updateUserRole));
router.get('/users/available', authMiddleware, wrap(userController.listAvailableUsers));

// ==================== 项目管理 ====================
router.get('/projects', authMiddleware, wrap(projectController.listProjects));
router.post('/projects', authMiddleware, wrap(projectController.createProject));
router.put('/projects/:id', authMiddleware, wrap(projectController.updateProject));
router.post('/projects/:id/members', authMiddleware, wrap(projectController.addMember));
router.put('/projects/:id/members/:memberUserId', authMiddleware, wrap(projectController.updateMember));
router.delete('/projects/:id/members/:memberUserId', authMiddleware, wrap(projectController.removeMember));
router.post('/projects/:id/groups', authMiddleware, wrap(projectController.createGroup));
router.put('/projects/:id/groups/:groupId', authMiddleware, wrap(projectController.updateGroup));
router.delete('/projects/:id/groups/:groupId', authMiddleware, wrap(projectController.deleteGroup));

// ==================== 项目计划 ====================
router.get('/projects/:projectId/plan', authMiddleware, wrap(planController.getPlan));
router.get('/projects/:projectId/plan/tasks', authMiddleware, wrap(planController.getPlanTasks));
router.put('/projects/:projectId/plan', authMiddleware, wrap(planController.updatePlan));
// 列配置
router.get('/projects/:projectId/plan/columns', authMiddleware, wrap(planController.getPlanColumns));
router.put('/projects/:projectId/plan/columns', authMiddleware, wrap(planController.savePlanColumns));
// 任务编辑 / 层级调整
router.post('/projects/:projectId/plan/tasks', authMiddleware, wrap(planController.createPlanTask));
router.put('/projects/:projectId/plan/tasks/:taskId', authMiddleware, wrap(planController.updatePlanTask));
router.delete('/projects/:projectId/plan/tasks/:taskId', authMiddleware, wrap(planController.deletePlanTask));
router.patch('/projects/:projectId/plan/tasks/:taskId/move', authMiddleware, wrap(planController.movePlanTask));
// 依赖关系与自动排期
router.get('/projects/:projectId/plan/dependencies', authMiddleware, wrap(planController.getPlanDependencies));
router.get('/projects/:projectId/plan/critical-path', authMiddleware, wrap(planController.getPlanCriticalPath));
router.post('/projects/:projectId/plan/dependencies', authMiddleware, wrap(planController.createPlanDependency));
router.put('/projects/:projectId/plan/dependencies/:dependencyId', authMiddleware, wrap(planController.updatePlanDependency));
router.delete('/projects/:projectId/plan/dependencies/:dependencyId', authMiddleware, wrap(planController.deletePlanDependency));
// 资源分配
router.get('/projects/:projectId/plan/tasks/:taskId/assignees', authMiddleware, wrap(planController.getPlanTaskAssignees));
router.post('/projects/:projectId/plan/tasks/:taskId/assignees', authMiddleware, wrap(planController.createPlanTaskAssignee));
router.put('/projects/:projectId/plan/tasks/:taskId/assignees/:assigneeId', authMiddleware, wrap(planController.updatePlanTaskAssignee));
router.delete('/projects/:projectId/plan/tasks/:taskId/assignees/:assigneeId', authMiddleware, wrap(planController.deletePlanTaskAssignee));
// 交付物
router.get('/projects/:projectId/plan/tasks/:taskId/deliverables', authMiddleware, wrap(planController.getPlanTaskDeliverables));
router.post('/projects/:projectId/plan/tasks/:taskId/deliverables', authMiddleware, wrap(planController.createPlanTaskDeliverable));
router.put('/projects/:projectId/plan/deliverables/:deliverableId', authMiddleware, wrap(planController.updatePlanTaskDeliverable));
router.delete('/projects/:projectId/plan/deliverables/:deliverableId', authMiddleware, wrap(planController.deletePlanTaskDeliverable));
// 任务链接
router.get('/projects/:projectId/plan/tasks/:taskId/links', authMiddleware, wrap(planController.getPlanTaskLinks));
router.post('/projects/:projectId/plan/tasks/:taskId/links', authMiddleware, wrap(planController.createPlanTaskLink));
router.put('/projects/:projectId/plan/links/:linkId', authMiddleware, wrap(planController.updatePlanTaskLink));
router.delete('/projects/:projectId/plan/links/:linkId', authMiddleware, wrap(planController.deletePlanTaskLink));
// 版本管理与恢复
router.get('/projects/:projectId/plan/versions', authMiddleware, wrap(planController.listPlanVersions));
router.post('/projects/:projectId/plan/versions', authMiddleware, wrap(planController.savePlanVersion));
router.get('/projects/:projectId/plan/versions/:versionId', authMiddleware, wrap(planController.getPlanVersionDetail));
router.post('/projects/:projectId/plan/versions/:versionId/restore', authMiddleware, wrap(planController.restorePlanVersion));
router.delete('/projects/:projectId/plan/versions/:versionId', authMiddleware, wrap(planController.deletePlanVersion));
// Excel 导入 / 导出（阶段 7）
import { planImportUpload } from '../middleware/upload';
router.get('/projects/:projectId/plan/export.xlsx', authMiddleware, wrap(planController.exportPlanExcel));
router.get('/projects/:projectId/plan/import/template.xlsx', authMiddleware, wrap(planController.downloadPlanImportTemplate));
router.post('/projects/:projectId/plan/import/preview', authMiddleware, planImportUpload, wrap(planController.previewPlanImport));
router.post('/projects/:projectId/plan/import/apply', authMiddleware, planImportUpload, wrap(planController.applyPlanImport));

// AI 生成 / 应用 / 质检
router.post('/projects/:projectId/plan/ai/generate', authMiddleware, wrap(planAiController.generatePlanAiDraft));
router.post('/projects/:projectId/plan/ai/apply', authMiddleware, wrap(planAiController.applyPlanAiDraftController));
router.post('/projects/:projectId/plan/ai/review', authMiddleware, wrap(planAiController.reviewPlanController));
// AI 运行记录（只读，项目可见）
router.get('/projects/:projectId/plan/ai/runs', authMiddleware, wrap(planAiController.listPlanAiRunsController));
router.get('/projects/:projectId/plan/ai/runs/:runId', authMiddleware, wrap(planAiController.getPlanAiRunDetailController));
// 分享管理（阶段 8，仅总监/管理员与项目经理）
router.get('/projects/:projectId/plan/shares', authMiddleware, wrap(planShareController.listShares));
router.post('/projects/:projectId/plan/shares', authMiddleware, wrap(planShareController.createShare));
router.put('/projects/:projectId/plan/shares/:shareId', authMiddleware, wrap(planShareController.updateShare));
router.delete('/projects/:projectId/plan/shares/:shareId', authMiddleware, wrap(planShareController.deleteShare));

// ==================== 工作日志 ====================
router.get('/logs', authMiddleware, wrap(logController.listLogs));
router.get('/logs/stats', authMiddleware, wrap(logController.logStats));
router.get('/logs/export', authMiddleware, wrap(logController.exportLogs));
router.get('/logs/:id', authMiddleware, wrap(logController.getLog));
router.post('/logs', authMiddleware, wrap(logController.saveLog));
router.delete('/logs/:id', authMiddleware, wrap(logController.deleteLog));
router.post('/logs/optimize', authMiddleware, wrap(logController.optimizeLog));
router.post('/logs/assist', authMiddleware, wrap(logController.assistLog));
router.post('/logs/assist/review', authMiddleware, wrap(logController.reviewLog));
router.post('/logs/apply-suggestions', authMiddleware, wrap(logController.applySuggestions));

// ==================== 今日待办（新填报流程） ====================
router.get('/todos/history', authMiddleware, wrap(todoController.listTodoHistory));
router.get('/todos', authMiddleware, wrap(todoController.listTodos));
router.put('/todos', authMiddleware, wrap(todoController.saveTodos));

// ==================== 报告 ====================
router.post('/reports/generate', authMiddleware, wrap(reportController.generateReport));
router.get('/reports', authMiddleware, wrap(reportController.listReports));
router.get('/reports/:id', authMiddleware, wrap(reportController.getReport));
router.delete('/reports/:id', authMiddleware, wrap(reportController.deleteReport));

// ==================== 提示词 ====================
router.get('/prompts', authMiddleware, wrap(promptController.listPrompts));
router.post('/prompts', authMiddleware, wrap(promptController.createPrompt));
router.put('/prompts/:id', authMiddleware, wrap(promptController.updatePrompt));
router.delete('/prompts/:id', authMiddleware, wrap(promptController.deletePrompt));
// 系统默认提示词（仅系统管理员可改；控制器内从数据库校验角色）
router.put('/system-prompts/:id', authMiddleware, wrap(promptController.updateSystemPrompt));

// ==================== AI 对话 ====================
router.get('/chat/providers', authMiddleware, wrap(chatController.getProviders));
router.get('/chat/conversations', authMiddleware, wrap(chatController.listConversations));
router.post('/chat/conversations', authMiddleware, wrap(chatController.createConversation));
router.delete('/chat/conversations/:id', authMiddleware, wrap(chatController.deleteConversation));
router.get('/chat/conversations/:id/messages', authMiddleware, wrap(chatController.getMessages));
router.post('/chat/conversations/:id/messages', authMiddleware, wrap(chatController.sendMessage));
router.post(
  '/chat/conversations/:id/messages/stream',
  authMiddleware,
  wrap(chatController.sendMessageStream)
);

// ==================== 系统配置 / 用户 AI 配置 / 菜单开关 ====================
import * as systemConfigController from '../controllers/systemConfig.controller';
// 管理员：系统设置（AI Key、菜单开关）
router.get('/admin/config', authMiddleware, wrap(systemConfigController.getAdminConfig));
router.put('/admin/config', authMiddleware, wrap(systemConfigController.updateAdminConfig));
// 用户：自己的 AI Key 配置
router.get('/ai-config', authMiddleware, wrap(systemConfigController.getMyAiConfig));
router.put('/ai-config', authMiddleware, wrap(systemConfigController.updateMyAiConfig));
// 菜单可见性（前端侧边栏动态显示）
router.get('/config/menus', authMiddleware, wrap(systemConfigController.getVisibleMenus));

// ==================== 修改审批（日志/报告跨周修改） ====================
import * as approvalController from '../controllers/approval.controller';
router.post('/approvals', authMiddleware, wrap(approvalController.createApproval));
router.get('/approvals/mine', authMiddleware, wrap(approvalController.listMyApprovals));
router.get('/approvals/pending', authMiddleware, wrap(approvalController.listPendingApprovals));
router.put('/approvals/:id', authMiddleware, wrap(approvalController.handleApproval));

// ==================== 报告编辑 ====================
router.put('/reports/:id', authMiddleware, wrap(reportController.updateReport));

// ==================== 用户反馈 ====================
import * as feedbackController from '../controllers/feedback.controller';
router.post('/feedback', authMiddleware, wrap(feedbackController.createFeedback));
router.get('/feedback/mine', authMiddleware, wrap(feedbackController.listMyFeedback));
router.get('/admin/feedback', authMiddleware, wrap(feedbackController.listAllFeedback));
router.put('/admin/feedback/:id', authMiddleware, wrap(feedbackController.replyFeedback));

// ==================== 版本管理 ====================
import * as versionController from '../controllers/version.controller';
router.get('/versions', authMiddleware, wrap(versionController.listVersions));
router.get('/admin/versions', authMiddleware, wrap(versionController.listAdminVersions));
router.post('/admin/versions', authMiddleware, wrap(versionController.releaseVersion));
router.delete('/admin/versions/:id', authMiddleware, wrap(versionController.deleteVersion));

// ==================== 收件箱通知 ====================
import * as notificationController from '../controllers/notification.controller';
router.get('/notifications', authMiddleware, wrap(notificationController.listNotifications));
router.get('/notifications/unread-count', authMiddleware, wrap(notificationController.unreadCount));
router.put('/notifications/:id/read', authMiddleware, wrap(notificationController.markRead));
router.put('/notifications/read-all', authMiddleware, wrap(notificationController.markAllRead));

// ==================== AI 用量统计 ====================
import * as aiUsageController from '../controllers/aiUsage.controller';
// 个人用量（所有登录用户，工作台使用）
router.get('/ai-usage/my', authMiddleware, wrap(aiUsageController.myOverview));
// 全局用量（仅项目总监/管理员）
router.get('/ai-usage/overview', authMiddleware, wrap(aiUsageController.overview));

export default router;
