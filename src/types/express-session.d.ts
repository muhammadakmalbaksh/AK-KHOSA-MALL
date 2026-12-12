import "express-session";

declare module "express-session" {
  interface SessionData {
    user?: {
      id: string;
      email: string;
      role: "buyer" | "seller" | "admin";
      sellerStatus: "pending" | "approved" | "suspended" | null;
    };
    csrfToken?: string;
  }
}
