import { describe, expect, it } from "vitest";
import { formatQuestionMoney } from "../src/business-intelligence/question-money.js";

describe("Ask TradeOS exact currency presentation", () => {
  it("respects zero, two and three minor-unit exponents", () => {
    expect(formatQuestionMoney(1234, "GHS")).toBe("₵12.34");
    expect(formatQuestionMoney(1234, "UGX")).toBe("USh 1,234");
    expect(formatQuestionMoney(1234, "TND")).toBe("DT 1.234");
    expect(formatQuestionMoney(-6500, "UGX")).toBe("−USh 6,500");
    expect(formatQuestionMoney(1234, "TND", true)).toBe("+DT 1.234");
    expect(formatQuestionMoney(0, "GHS", true)).toBe("₵0.00");
  });
  it("does not lose digits at the integer safety boundary or invent a fallback", () => {
    expect(formatQuestionMoney(Number.MAX_SAFE_INTEGER, "GHS")).toBe("₵90,071,992,547,409.91");
    for (const value of [NaN, Infinity, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
      expect(formatQuestionMoney(value, "GHS")).toBe("Amount unavailable");
    }
    expect(formatQuestionMoney(1234, "XXX")).toBe("Amount unavailable");
  });
});
