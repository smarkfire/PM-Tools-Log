/**
 * 计划导入文件上传中间件
 * - multer 内存模式（不落盘，避免临时文件泄漏）；
 * - 仅接受 .xlsx，单文件，大小上限 10MB；
 * - 上传错误统一转换为 400/413 JSON，避免进入全局错误中间件返回 500。
 */
import path from 'path';
import { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import { fail } from '../utils/response';
import { PLAN_IMPORT_MAX_BYTES } from '../services/planExcel.service';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: PLAN_IMPORT_MAX_BYTES,
    files: 1,
    fields: 20,
    fieldSize: 1024 * 1024,
  },
  fileFilter: (_req, file, callback) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (ext !== '.xlsx') {
      callback(new Error('仅支持 .xlsx 文件'));
      return;
    }
    callback(null, true);
  },
});

/** 解析 multipart/form-data 中的单个 file 字段 */
export function planImportUpload(req: Request, res: Response, next: NextFunction): void {
  upload.single('file')(req, res, (err: any) => {
    if (!err) {
      next();
      return;
    }
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        const limitMb = Math.floor(PLAN_IMPORT_MAX_BYTES / 1024 / 1024);
        res.status(413).json(fail(`文件超过 ${limitMb}MB 上限`, 413));
        return;
      }
      res.status(400).json(fail(`上传失败：${err.message}`));
      return;
    }
    res.status(400).json(fail(err.message || '上传文件不合法'));
  });
}
