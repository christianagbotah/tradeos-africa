import {validAccountObligationOverview,type AccountObligationOverview,type AccountObligationKind} from "@tradeos/contracts";
import type {DatabasePool} from "../db.js";
import {ReportError} from "../reports.js";
import {loadSupplierProcurementActivity} from "./supplier-procurement-service.js";
import {loadCustomerTradingActivity} from "./customer-trading-service.js";

/** Single-statement snapshot, complete open obligations for one account/branch.
 * The timestamp is the database clock, not the client device clock. */
export async function loadAccountObligationOverview(pool:DatabasePool,businessId:string,branchId:string,kind:AccountObligationKind,accountId:string):Promise<AccountObligationOverview>{
 const party=kind==="customer"?"customers":"suppliers";
 const table=kind==="customer"?"customer_credit_obligations":"supplier_credit_obligations";
 const fk=kind==="customer"?"customer_id":"supplier_id";
 const result=await pool.query(`
  SELECT b.currency_code, now() AS as_of,
   COALESCE(SUM(o.open_minor),0)::text AS open_minor,
   COALESCE(SUM(o.open_minor) FILTER (WHERE o.due_at<now()),0)::text AS past_due_minor,
   COALESCE(SUM(o.open_minor) FILTER (WHERE o.due_at>=now() AND o.due_at<=now()+interval '168 hours'),0)::text AS due_soon_minor,
   COALESCE(SUM(o.open_minor) FILTER (WHERE o.due_at>now()+interval '168 hours'),0)::text AS later_minor,
   COUNT(o.id)::text AS open_count,
   COUNT(o.id) FILTER (WHERE o.due_at<now())::text AS past_due_count,
   COUNT(o.id) FILTER (WHERE o.due_at>=now() AND o.due_at<=now()+interval '168 hours')::text AS due_soon_count,
   COUNT(o.id) FILTER (WHERE o.due_at>now()+interval '168 hours')::text AS later_count,
   COUNT(o.id) FILTER (WHERE o.currency_code<>b.currency_code)::text AS wrong_currency
  FROM ${party} p JOIN businesses b ON b.id=p.business_id AND b.status='ACTIVE'
  JOIN branches br ON br.business_id=b.id AND br.id=$2 AND br.is_active=true
  LEFT JOIN ${table} o ON o.business_id=b.id AND o.branch_id=br.id AND o.${fk}=p.id AND o.open_minor>0
  WHERE p.business_id=$1 AND p.id=$3 GROUP BY b.currency_code
 `,[businessId,branchId,accountId]);
 const r=result.rows[0];
 if(!r)throw new ReportError("Account not found","ACCOUNT_NOT_FOUND",404);
 const overview:AccountObligationOverview={businessId,branchId,kind,accountId,currencyCode:r.currency_code,asOf:new Date(r.as_of).toISOString(),
   openMinor:Number(r.open_minor),pastDueMinor:Number(r.past_due_minor),dueWithin7DaysMinor:Number(r.due_soon_minor),laterMinor:Number(r.later_minor),
   openCount:Number(r.open_count),pastDueCount:Number(r.past_due_count),dueWithin7DaysCount:Number(r.due_soon_count),laterCount:Number(r.later_count)};
 if(Number(r.wrong_currency)!==0||!validAccountObligationOverview(overview,businessId,branchId,kind,accountId,r.currency_code))
   throw new ReportError("Account obligations could not be reconciled","ACCOUNT_OBLIGATION_INTEGRITY",409);
 if(kind==="supplier")overview.supplierActivity=await loadSupplierProcurementActivity(pool,businessId,branchId,accountId);
 else overview.customerActivity=await loadCustomerTradingActivity(pool,businessId,branchId,accountId);
 return overview;
}
