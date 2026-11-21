import { Request, Response, NextFunction, Router } from "express";
import { handlePrismaError, AppError } from "../utils/prismaError";

export function ok(res: Response | any, data: any, message?: string, meta?: any) {
  const body: any = { success: true, data };
  if (message) body.message = message;
  if (meta) body.meta = meta;
  res.json(body);
}

export function fail(res: Response | any, status: number, code: string, message: string, details?: any) {
  res.status(status).json({ success: false, error: { code, message, details } });
}

export function sendError(res: Response | any, err: unknown) {
  const appErr = handlePrismaError(err);
  fail(res, appErr.statusCode, appErr.errorCode, appErr.message, appErr.details);
}

export const wrapHandler = (h: any): any => {
  if (Array.isArray(h)) return h.map(wrapHandler);
  if (typeof h !== "function") return h;
  if (h.length === 4) return h; // Express error handler
  return (req: Request | any, res: Response | any, next: NextFunction) => {
    try {
      const result = h(req, res, next);
      if (result && typeof result.catch === "function") {
        result.catch(next);
      }
      return result;
    } catch (syncErr) {
      next(syncErr);
    }
  };
};

export function createRouter(): Router {
  const router = Router();
  const methods = ["get", "post", "put", "patch", "delete"] as const;
  for (const method of methods) {
    const original = (router as any)[method].bind(router);
    (router as any)[method] = (path: any, ...handlers: any[]) => {
      return original(path, ...handlers.map(wrapHandler));
    };
  }
  return router;
}
