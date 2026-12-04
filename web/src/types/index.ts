/**
 * 前端类型定义
 */

/** 全局角色 */
export type GlobalRole = 'director' | 'admin' | 'manager' | 'leader' | 'member';

/** 项目内角色 */
export type ProjectRole = 'manager' | 'leader' | 'member';

export interface AuthUser {
  id: number;
  username: string;
  displayName: string;
  role: GlobalRole;
}

export interface Membership {
  projectId: number;
  projectName: string;
  projectRole: ProjectRole;
  groupId: number | null;
  groupName: string | null;
}

export interface UserInfo extends AuthUser {
  email: string;
  memberships: Membership[];
  created_at: string;
}

export interface Project {
  id: number;
  name: string;
  description: string | null;
  status: string;
  created_by: number;
  start_date: string | null;
  end_date: string | null;
  member_count: number;
  log_count: number;
  groups: ProjectGroup[];
  members: ProjectMember[];
  myRole: ProjectRole | null;
}

export interface ProjectGroup {
  id: number;
  project_id: number;
  name: string;
  leader_id: number | null;
  leaderName?: string | null;
}

export interface ProjectMember {
  userId: number;
  username: string;
  displayName: string;
  projectRole: ProjectRole;
  groupId: number | null;
  groupName: string | null;
  /** 多组归属（一人可同时属于多个小组） */
  groupIds?: number[];
  groupNames?: string[];
}

/** 日志的小组标记（含该组投入工时） */
export interface LogGroupMark {
  groupId: number;
  groupName?: string;
  hours?: number | null;
}

export interface WorkLog {
  id: number;
  user_id: number;
  project_id: number | null;
  log_date: string;
  content: string;
  optimized_content: string | null;
  ai_provider: string | null;
  hours: number | null;
  /** 日志来源：v1 旧版填报 / v2 新版对话式 */
  source: string;
  /** AI 质检得分（0~100，v2 日志保存时记录） */
  ai_score: number | null;
  created_at: string;
  updated_at: string;
  user_name?: string;
  username?: string;
  project_name?: string;
  /** 涉及的小组标记（跨组协作） */
  group_marks?: LogGroupMark[];
  /** 跨周修改申请状态：none=未申请 pending=待审批 approved=已通过（可编辑一次） */
  edit_approval_status?: 'none' | 'pending' | 'approved';
  /** 最近更新时间（编辑保存后刷新） */
  updated_at?: string;
}

export interface LogStats {
  scopeType: 'self' | 'team';
  total: number;
  today: number;
  activeUsers: number;
  avgScore: number | null;
  todayScore: number | null;
  todayUsers: number;
  weekProgress: { filled: number; total: number };
  trend7d: { date: string; cnt: number }[];
  byProject: { id: number; name: string; cnt: number }[];
}

export interface UserPrompt {
  id: number;
  user_id: number;
  type: 'log_optimize' | 'report' | 'chat';
  name: string;
  content: string;
  is_default: boolean;
  created_at: string;
  updated_at: string;
}

/** 系统默认提示词（用户无自定义时使用） */
export interface SystemPrompt {
  id: number;
  type: 'log_optimize' | 'log_review' | 'report' | 'chat' | 'log_template';
  name: string;
  content: string;
}

export interface Conversation {
  id: number;
  user_id: number;
  title: string;
  provider: string;
  created_at: string;
  updated_at: string;
}

export interface ChatMessage {
  id: number;
  conversation_id: number;
  role: 'user' | 'assistant';
  content: string;
  /** AI 思考过程（仅 assistant 消息，可能为空） */
  think?: string | null;
  created_at: string;
}

export interface Report {
  id: number;
  type: 'weekly' | 'monthly';
  scope: 'personal' | 'project' | 'group';
  user_id: number;
  target_user_id: number | null;
  project_id: number | null;
  /** 项目报告指定的小组（按小组生成时非空） */
  group_id?: number | null;
  period_start: string;
  period_end: string;
  content: string;
  ai_provider: string | null;
  created_at: string;
  generator_name?: string;
  target_name?: string | null;
  project_name?: string | null;
  group_name?: string | null;
}
