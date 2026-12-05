import { describe, expect, it } from "vitest";
import { smtpAcceptedRecipient } from "../src/supplier-document-delivery-worker.js";

describe("SMTP exact recipient acceptance", () => {
  const target = "customer@example.test";
  it("accepts exact strings and the legacy structured response case-insensitively", () => {
    expect(smtpAcceptedRecipient(["CUSTOMER@example.test"], target)).toBe(true);
    expect(smtpAcceptedRecipient([{address:target}], target)).toBe(true);
  });
  it("fails closed on absent or malformed acceptance and mismatched recipients", () => {
    for (const value of [null, undefined, target, {}, [], [null, 42, {}, {address:42}], ["other@example.test"], [target+".invalid"]]) {
      expect(smtpAcceptedRecipient(value, target)).toBe(false);
    }
    expect(smtpAcceptedRecipient([""], "")).toBe(false);
  });
});
