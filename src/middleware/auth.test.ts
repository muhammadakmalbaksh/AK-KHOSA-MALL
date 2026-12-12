import type { NextFunction, Request, Response } from "express";
import { describe, expect, it } from "vitest";
import { requireRole } from "./auth.js";

function invokeRoleCheck(user: Request["session"]["user"], ...roles: Array<"buyer" | "seller" | "admin">) {
  let statusCode = 200;
  let responseBody: unknown;
  let nextCalled = false;
  const res = {
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(body: unknown) {
      responseBody = body;
      return this;
    },
  } as unknown as Response;
  const req = { session: { user } } as Request;
  const next: NextFunction = () => {
    nextCalled = true;
  };
  requireRole(...roles)(req, res, next);
  return { statusCode, responseBody, nextCalled };
}

describe("role authorization", () => {
  it("does not allow a buyer to perform admin actions", () => {
    const result = invokeRoleCheck({ id: "buyer", email: "buyer@example.com", role: "buyer", sellerStatus: null }, "admin");
    expect(result.statusCode).toBe(403);
    expect(result.nextCalled).toBe(false);
  });

  it("blocks sellers until they are explicitly approved", () => {
    const result = invokeRoleCheck({ id: "seller", email: "seller@example.com", role: "seller", sellerStatus: "pending" }, "seller");
    expect(result.statusCode).toBe(403);
    expect(result.nextCalled).toBe(false);
  });

  it("allows an approved seller through seller-only authorization", () => {
    const result = invokeRoleCheck({ id: "seller", email: "seller@example.com", role: "seller", sellerStatus: "approved" }, "seller");
    expect(result.nextCalled).toBe(true);
    expect(result.statusCode).toBe(200);
  });
});
