import type { NextFunction, Request, Response } from "express";

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  if (!req.session.user) {
    res.status(401).json({ error: "Authentication required" });
    return;
  }
  next();
}

export function requireRole(...roles: Array<"buyer" | "seller" | "admin">) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const user = req.session.user;
    if (!user || !roles.includes(user.role)) {
      res.status(user ? 403 : 401).json({ error: user ? "Insufficient permissions" : "Authentication required" });
      return;
    }
    if (user.role === "seller" && user.sellerStatus !== "approved") {
      res.status(403).json({ error: "Seller account is not approved" });
      return;
    }
    next();
  };
}

export function requireCsrf(req: Request, res: Response, next: NextFunction): void {
  const provided = req.get("x-csrf-token");
  if (!req.session.csrfToken || !provided || provided !== req.session.csrfToken) {
    res.status(403).json({ error: "Invalid CSRF token" });
    return;
  }
  next();
}
