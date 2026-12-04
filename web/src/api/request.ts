/**
 * Axios 实例与请求/响应拦截器
 */
import axios from 'axios';
import { ElMessage } from 'element-plus';

// 子路径部署：BASE_URL 来自 vite base（如 /coalchemllm/log/），API 走同前缀
const BASE = import.meta.env.BASE_URL;

const request = axios.create({
  baseURL: `${BASE}api`,
  timeout: 120000, // AI 接口可能较慢
});

// 请求拦截器：附加 token
request.interceptors.request.use((config) => {
  const token = localStorage.getItem('token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// 响应拦截器：统一处理错误
request.interceptors.response.use(
  (response) => {
    // 二进制下载（如导出 Excel）直接放行，不走 JSON code 校验
    if (response.config.responseType === 'blob' || response.data instanceof Blob) {
      return response.data;
    }
    const res = response.data;
    if (res && res.code !== 0) {
      // silent：由调用方（如质检弹窗）自行展示友好错误，避免重复或英文提示
      if (!(response.config as any).silent) ElMessage.error(res.message || '请求失败');
      return Promise.reject(new Error(res.message));
    }
    return res;
  },
  (error) => {
    if (error.response?.status === 401) {
      localStorage.removeItem('token');
      localStorage.removeItem('user');
      const loginPath = `${BASE}login`;
      if (window.location.pathname !== loginPath) {
        window.location.href = loginPath;
      }
      ElMessage.error('登录已过期，请重新登录');
    } else {
      // 依赖成环由计划页用 WBS 路径弹窗提示，避免同时弹出 ID 路径的重复提示
      const url = String(error.config?.url || '');
      const cycle = error.response?.data?.data?.cycle;
      if (!(error.config as any)?.silent && !(url.includes('/plan/dependencies') && Array.isArray(cycle))) {
        const msg = error.response?.data?.message || error.message || '网络错误';
        ElMessage.error(msg);
      }
    }
    return Promise.reject(error);
  }
);

export default request;
