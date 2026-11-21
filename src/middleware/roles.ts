import { fail } from "../lib/response";

export function requireRole(...roles: string[]) {
  return (req: any, res: any, next: any) => {
    if (!req.user || !roles.includes(req.user.role)) return fail(res, 403, "FORBIDDEN", "Akses ditolak");
    next();
  };
}
