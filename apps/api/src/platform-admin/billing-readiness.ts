import {getCurrencyMeta} from "@tradeos/contracts";
import type { DatabasePool } from "../db.js";
import { PlatformAdminError, type PlatformAdminContext } from "./security.js";

const BILLING_ROLES = new Set(["SUPER_ADMIN", "PLATFORM_ADMIN", "BILLING"]);

export async function listBillingReadiness(pool: DatabasePool, actor: PlatformAdminContext) {
  if (!BILLING_ROLES.has(actor.role)) {
    throw new PlatformAdminError("Billing review permission required", 403, "ADMIN_BILLING_REVIEW_FORBIDDEN");
  }
  const result = await pool.query<{
    subscription_id: string; business_name: string; plan_name: string;
    status: string; period_start: Date | null; period_end: Date | null;
    currency_code: string; amount_minor: string; review_status: string; subscription_version:Date; plan_version:Date;
  }>(`
    SELECT s.id AS subscription_id,b.name AS business_name,p.name AS plan_name,
      s.status,s.current_period_starts_at AS period_start,s.current_period_ends_at AS period_end,
      p.currency_code,p.amount_minor::text,s.updated_at AS subscription_version,p.updated_at AS plan_version,
      CASE
        WHEN b.status <> 'ACTIVE' OR s.status <> 'ACTIVE' THEN 'INACTIVE_OR_TRIAL'
        WHEN s.current_period_starts_at IS NULL OR s.current_period_ends_at IS NULL
          OR s.current_period_ends_at <= s.current_period_starts_at THEN 'PERIOD_REQUIRED'
        WHEN EXISTS (
          SELECT 1 FROM subscription_invoices i
          WHERE i.business_id=s.business_id AND i.status <> 'VOID'
            AND i.period_start < s.current_period_ends_at
            AND i.period_end > s.current_period_starts_at
        ) THEN 'OVERLAPPING_INVOICE'
        WHEN s.current_period_ends_at <= now() THEN 'PERIOD_EXPIRED'
        WHEN s.current_period_starts_at > now() THEN 'PERIOD_NOT_STARTED'
        WHEN s.cancel_at_period_end THEN 'CANCELLATION_REVIEW'
        WHEN NOT p.is_active OR p.billing_interval = 'CUSTOM' OR p.amount_minor <= 0 THEN 'PLAN_REVIEW'
        WHEN p.updated_at > s.current_period_starts_at OR s.updated_at > s.current_period_starts_at THEN 'HISTORY_REVIEW'
        ELSE 'PRICE_AND_TAX_REVIEW'
      END AS review_status
    FROM business_subscriptions s
    JOIN businesses b ON b.id=s.business_id
    JOIN subscription_plans p ON p.id=s.plan_id
    ORDER BY b.name,s.id LIMIT 201
  `);
  return {
    truncated: result.rows.length > 200,
    subscriptions: result.rows.slice(0, 200).map(row => ({
      subscriptionId: row.subscription_id, businessName: row.business_name,
      planName: row.plan_name, status: row.status,
      periodStart: row.period_start?.toISOString() ?? null,
      periodEnd: row.period_end?.toISOString() ?? null,
      currentPlanPrice: { currencyCode: row.currency_code, minorUnits: row.amount_minor },
      reviewStatus: row.review_status,
      subscriptionVersion:row.subscription_version.toISOString(),planVersion:row.plan_version.toISOString(),
      currencySymbol:getCurrencyMeta(row.currency_code)?.symbol??row.currency_code,
    })),
  };
}
