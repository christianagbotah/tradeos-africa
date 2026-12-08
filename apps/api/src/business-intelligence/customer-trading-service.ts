import {validCustomerTradingActivity,type CustomerTradingActivity} from "@tradeos/contracts";
import type {DatabasePool} from "../db.js";
import {ReportError} from "../reports.js";

/** Match the financial report's posted sale/return boundaries, with customer
 * and branch restrictions. Credit collections are reported separately. */
export async function loadCustomerTradingActivity(pool:DatabasePool,businessId:string,branchId:string,customerId:string):Promise<CustomerTradingActivity>{
 const result=await pool.query(`
 WITH scope AS (
  SELECT b.currency_code,now() AS as_of,now()-interval '720 hours' AS start_at
  FROM customers c JOIN businesses b ON b.id=c.business_id AND b.status='ACTIVE'
  JOIN branches br ON br.business_id=b.id AND br.id=$2 AND br.is_active=true
  WHERE c.business_id=$1 AND c.id=$3
 ), sales_scope AS (
  SELECT COUNT(*) AS sales_count,COALESCE(SUM(s.subtotal_net_minor),0) AS gross_revenue,
    COUNT(*) FILTER(WHERE s.currency_code<>x.currency_code OR s.subtotal_net_minor<0) AS invalid
  FROM sales s CROSS JOIN scope x WHERE s.business_id=$1 AND s.branch_id=$2 AND s.customer_id=$3
    AND s.status IN ('COMPLETED','PARTIALLY_REFUNDED','REFUNDED') AND s.completed_at>=x.start_at AND s.completed_at<x.as_of
 ), return_scope AS (
  SELECT COUNT(*) AS return_count,COALESCE(SUM(r.net_revenue_reversal_minor),0) AS reversal,
    COUNT(*) FILTER(WHERE r.currency_code<>x.currency_code OR s.currency_code<>x.currency_code OR r.net_revenue_reversal_minor<0) AS invalid
  FROM return_cases r JOIN sales s ON s.id=r.original_sale_id AND s.business_id=r.business_id
  CROSS JOIN scope x WHERE r.business_id=$1 AND r.branch_id=$2 AND s.customer_id=$3
    AND r.status IN ('PROCESSING','COMPLETED') AND COALESCE(r.completed_at,r.created_at)>=x.start_at AND COALESCE(r.completed_at,r.created_at)<x.as_of
 ), payment_scope AS (
  SELECT COUNT(*) AS payment_count,COALESCE(SUM(p.amount_minor),0) AS collected,
    COUNT(*) FILTER(WHERE p.currency_code<>x.currency_code) AS invalid
  FROM customer_payments p CROSS JOIN scope x WHERE p.business_id=$1 AND p.branch_id=$2 AND p.customer_id=$3
    AND p.status='SUCCEEDED' AND p.received_at>=x.start_at AND p.received_at<x.as_of
 )
 SELECT x.*,s.sales_count,s.gross_revenue,r.return_count,r.reversal,p.payment_count,p.collected,
  (s.invalid+r.invalid+p.invalid) AS invalid
 FROM scope x CROSS JOIN sales_scope s CROSS JOIN return_scope r CROSS JOIN payment_scope p
 `,[businessId,branchId,customerId]);
 const r=result.rows[0];
 if(!r)throw new ReportError("Customer not found","CUSTOMER_NOT_FOUND",404);
 const a:CustomerTradingActivity={businessId,branchId,customerId,currencyCode:r.currency_code,
   from:new Date(r.start_at).toISOString(),to:new Date(r.as_of).toISOString(),
   salesCount:Number(r.sales_count),grossRevenueMinor:Number(r.gross_revenue),returnCount:Number(r.return_count),
   revenueReversalMinor:Number(r.reversal),netRevenueMinor:Number(r.gross_revenue)-Number(r.reversal),
   creditPaymentCount:Number(r.payment_count),creditPaymentMinor:Number(r.collected)};
 if(Number(r.invalid)!==0||!validCustomerTradingActivity(a,{businessId,branchId,accountId:customerId,currencyCode:r.currency_code}))
  throw new ReportError("Customer activity could not be reconciled","CUSTOMER_ACTIVITY_INTEGRITY",409);
 return a;
}
