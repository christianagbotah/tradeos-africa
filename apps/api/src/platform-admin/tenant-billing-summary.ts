import {isSupportedCurrency,type AdminTenantBillingSummary} from "@tradeos/contracts";
import type {DatabasePool} from "../db.js";
import type {PlatformAdminContext} from "./security.js";
const ROLES=new Set(["SUPER_ADMIN","PLATFORM_ADMIN","BILLING"]);
function unavailable(reason:"ROLE_RESTRICTED"|"INTEGRITY_REVIEW"):AdminTenantBillingSummary{
 return {available:false,openInvoiceCount:null,overdueInvoiceCount:null,openBalanceMinor:null,overdueBalanceMinor:null,unavailableReason:reason};
}
type Row={currency_code:string;open_count:string;overdue_count:string;open_balance:string;overdue_balance:string;invalid_count:string;checked_at:Date};
export async function loadTenantBillingSummary(pool:DatabasePool,actor:PlatformAdminContext,businessId:string,tenantCurrency:string):Promise<AdminTenantBillingSummary>{
 if(!ROLES.has(actor.role))return unavailable("ROLE_RESTRICTED");
 const result=await pool.query<Row>(`
  SELECT currency_code,
   count(*) FILTER(WHERE total_minor>amount_paid_minor)::text AS open_count,
   count(*) FILTER(WHERE total_minor>amount_paid_minor AND due_at<now())::text AS overdue_count,
   COALESCE(sum(total_minor-amount_paid_minor) FILTER(WHERE total_minor>amount_paid_minor),0)::text AS open_balance,
   COALESCE(sum(total_minor-amount_paid_minor) FILTER(WHERE total_minor>amount_paid_minor AND due_at<now()),0)::text AS overdue_balance,
   count(*) FILTER(WHERE amount_paid_minor<0 OR total_minor<0 OR amount_paid_minor>total_minor)::text AS invalid_count,
   now() AS checked_at
  FROM subscription_invoices
  WHERE business_id=$1 AND status IN ('OPEN','PARTIALLY_PAID')
  GROUP BY currency_code ORDER BY currency_code
 `,[businessId]);
 const valid=(n:number)=>Number.isSafeInteger(n)&&n>=0;
 const balancesByCurrency=result.rows.map(r=>({currencyCode:r.currency_code,openInvoiceCount:Number(r.open_count),overdueInvoiceCount:Number(r.overdue_count),openBalanceMinor:Number(r.open_balance),overdueBalanceMinor:Number(r.overdue_balance)}));
 if(result.rows.some(r=>r.invalid_count!=="0"||!isSupportedCurrency(r.currency_code))||balancesByCurrency.some(r=>![r.openInvoiceCount,r.overdueInvoiceCount,r.openBalanceMinor,r.overdueBalanceMinor].every(valid)||r.overdueInvoiceCount>r.openInvoiceCount||r.overdueBalanceMinor>r.openBalanceMinor))return unavailable("INTEGRITY_REVIEW");
 const openInvoiceCount=balancesByCurrency.reduce((s,r)=>s+r.openInvoiceCount,0);
 const overdueInvoiceCount=balancesByCurrency.reduce((s,r)=>s+r.overdueInvoiceCount,0);
 if(!valid(openInvoiceCount)||!valid(overdueInvoiceCount))return unavailable("INTEGRITY_REVIEW");
 const scalar=isSupportedCurrency(tenantCurrency)&&balancesByCurrency.every(r=>r.currencyCode===tenantCurrency);
 return {available:true,openInvoiceCount,overdueInvoiceCount,balancesByCurrency,
  balanceCurrencyCode:scalar?tenantCurrency:null,
  openBalanceMinor:scalar?(balancesByCurrency[0]?.openBalanceMinor??0):null,
  overdueBalanceMinor:scalar?(balancesByCurrency[0]?.overdueBalanceMinor??0):null,
  ...(result.rows[0]?{checkedAt:result.rows[0].checked_at.toISOString()}:{})};
}
