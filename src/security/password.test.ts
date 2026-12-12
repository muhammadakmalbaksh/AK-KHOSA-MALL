import { describe, expect, it } from "vitest";
import { hashPassword, verifyPassword } from "./password.js";

describe("password hashing", () => {
  it("verifies the correct password and rejects an incorrect one", async () => {
    const encoded = await hashPassword("correct horse battery staple");
    expect(encoded).toMatch(/^scrypt\$[0-9a-f]{32}\$[0-9a-f]{128}$/);
    await expect(verifyPassword("correct horse battery staple", encoded)).resolves.toBe(true);
    await expect(verifyPassword("incorrect password", encoded)).resolves.toBe(false);
  });

  it("rejects malformed or unsupported stored hashes", async () => {
    await expect(verifyPassword("anything", "plain-text-secret")).resolves.toBe(false);
    await expect(verifyPassword("anything", "bcrypt$bad$hash")).resolves.toBe(false);
  });
});
