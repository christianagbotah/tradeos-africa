import { describe, expect, it } from "vitest";
import { dashboardQuickActionSegments } from "./dashboard-quick-actions";
import { visibleNavItems, type WorkspaceRole } from "../workspace/workspace-navigation";

function allowed(role: WorkspaceRole) {
  return new Set(visibleNavItems(role).map((item) => item.segment));
}

describe("dashboard role-aware quick actions", () => {
  it("promotes selling and merchant operations for owners", () => {
    expect(dashboardQuickActionSegments("OWNER")).toEqual(["sell", "catalog", "customers", "cashbook"]);
  });
  it("never offers forbidden financial operations to cashiers or viewers", () => {
    expect(dashboardQuickActionSegments("CASHIER")).toEqual(["sell", "catalog", "customers", "sales"]);
    expect(dashboardQuickActionSegments("VIEWER")).toEqual(["catalog", "customers", "sales", "settings"]);
    for (const role of ["CASHIER", "VIEWER"] as const) {
      expect(dashboardQuickActionSegments(role).every((segment) => allowed(role).has(segment))).toBe(true);
      expect(dashboardQuickActionSegments(role)).not.toContain("cashbook");
    }
  });
  it("does not render shortcuts before a valid role is resolved", () => {
    expect(dashboardQuickActionSegments(null)).toEqual([]);
  });
});

it("prioritizes food preparation for eligible owners but never grants kitchen access", () => {
  expect(dashboardQuickActionSegments("OWNER", "FOOD")).toEqual(["sell","kitchen","catalog","customers"]);
  expect(dashboardQuickActionSegments("MANAGER", "DRINKING_SPOT")).toContain("kitchen");
  expect(dashboardQuickActionSegments("CASHIER", "FOOD")).not.toContain("kitchen");
  expect(dashboardQuickActionSegments("OWNER", "RETAIL_HARDWARE")).not.toContain("kitchen");
  expect(dashboardQuickActionSegments("POS_ATTENDANT", "FOOD")).toEqual(["sell"]);
});

it("offers salon appointment shortcuts only in an eligible salon workspace",()=>{
 expect(dashboardQuickActionSegments("OWNER","SALON_BARBER")).toEqual(["sell","salon","catalog","customers"]);
 expect(dashboardQuickActionSegments("MANAGER","SALON_BARBER")).toContain("salon");
 expect(dashboardQuickActionSegments("CASHIER","SALON_BARBER")).not.toContain("salon");
 expect(dashboardQuickActionSegments("OWNER","FOOD")).not.toContain("salon");
});
