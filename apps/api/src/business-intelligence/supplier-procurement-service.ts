import {validSupplierProcurementActivity,type SupplierProcurementActivity} from "@tradeos/contracts";
import type {DatabasePool} from "../db.js";
import {ReportError} from "../reports.js";

/** Complete posted receipt, return and payment events in a rolling 720-hour
 * interval. Open orders are a current snapshot, including orders issued before
 * that interval. No stock, cash or payable mutation. */
export async function loadSupplierProcurementActivity(pool:DatabasePool,businessId:string,branchId:string,supplierId:string):Promise<SupplierProcurementActivity>{
 const result=await pool.query(`
 WITH scope AS (
  SELECT b.currency_code,now() AS as_of,now()-interval '720 hours' AS start_at,
    to_char(now() AT TIME ZONE br.timezone,'YYYY-MM-DD') AS local_date
  FROM suppliers s JOIN businesses b ON b.id=s.business_id AND b.status='ACTIVE'
  JOIN branches br ON br.business_id=b.id AND br.id=$2 AND br.is_active=true
  WHERE s.business_id=$1 AND s.id=$3
 ), receipts AS (
  SELECT COUNT(*) AS receipt_count,COALESCE(SUM(p.total_minor),0) AS receipt_minor,
   COALESCE(SUM(p.total_minor) FILTER(WHERE p.settlement_method='SUPPLIER_CREDIT'),0) AS credit_receipt,
   COUNT(*) FILTER(WHERE p.currency_code<>s.currency_code) AS invalid
  FROM purchases p CROSS JOIN scope s
  WHERE p.business_id=$1 AND p.branch_id=$2 AND p.supplier_id=$3 AND p.status='RECEIVED'
    AND p.received_at>=s.start_at AND p.received_at<s.as_of
 ), returns AS (
  SELECT COUNT(*) AS return_count,COALESCE(SUM(r.supplier_recovery_minor),0) AS recovery,
   COALESCE(SUM(r.supplier_recovery_minor) FILTER(WHERE r.recovery_method='CREDIT_NOTE'),0) AS credit_recovery,
   COUNT(*) FILTER(WHERE r.currency_code<>s.currency_code OR p.id IS NULL OR p.currency_code<>s.currency_code) AS invalid
  FROM purchase_return_cases r CROSS JOIN scope s
  LEFT JOIN purchases p ON p.id=r.original_purchase_id AND p.business_id=r.business_id AND p.branch_id=r.branch_id AND p.supplier_id=r.supplier_id
  WHERE r.business_id=$1 AND r.branch_id=$2 AND r.supplier_id=$3
    AND r.occurred_at>=s.start_at AND r.occurred_at<s.as_of
 ), payments AS (
  SELECT COUNT(*) AS payment_count,COALESCE(SUM(-l.balance_delta_minor::numeric),0) AS payment_minor,
   COUNT(*) FILTER(WHERE l.currency_code<>s.currency_code OR l.balance_delta_minor>=0) AS invalid
  FROM supplier_payable_ledger l CROSS JOIN scope s
  WHERE l.business_id=$1 AND l.branch_id=$2 AND l.supplier_id=$3 AND l.source_type='PAYMENT'
    AND l.occurred_at>=s.start_at AND l.occurred_at<s.as_of
 ), incomplete AS (
  SELECT o.expected_delivery_at
  FROM supplier_purchase_orders o CROSS JOIN scope s
  WHERE o.business_id=$1 AND o.branch_id=$2 AND o.supplier_id=$3 AND o.status='ISSUED'
  AND EXISTS (
   SELECT 1 FROM supplier_purchase_order_lines ol
   WHERE ol.business_id=o.business_id AND ol.order_id=o.id AND ol.quantity>(
    SELECT COALESCE(SUM(pl.purchase_quantity),0)
    FROM purchase_lines pl JOIN purchases p ON p.id=pl.purchase_id AND p.business_id=pl.business_id
    WHERE pl.business_id=o.business_id AND pl.purchase_order_line_id=ol.id
      AND p.purchase_order_id=o.id AND p.branch_id=o.branch_id AND p.supplier_id=o.supplier_id AND p.status='RECEIVED'
   )
  )
 ), orders AS (
  SELECT COUNT(*) AS open_count,COUNT(*) FILTER(WHERE i.expected_delivery_at<s.local_date::date) AS overdue_count,
   COUNT(*) FILTER(WHERE i.expected_delivery_at IS NULL) AS undated_count
  FROM incomplete i CROSS JOIN scope s
 )
 SELECT s.*,r.receipt_count,r.receipt_minor,r.credit_receipt,t.return_count,t.recovery,t.credit_recovery,
  p.payment_count,p.payment_minor,o.open_count,o.overdue_count,o.undated_count,(r.invalid+t.invalid+p.invalid) AS invalid
 FROM scope s CROSS JOIN receipts r CROSS JOIN returns t CROSS JOIN payments p CROSS JOIN orders o
 `,[businessId,branchId,supplierId]);
 const r=result.rows[0];
 if(!r)throw new ReportError("Supplier not found","SUPPLIER_NOT_FOUND",404);
 const v:SupplierProcurementActivity={businessId,branchId,supplierId,currencyCode:r.currency_code,
  from:new Date(r.start_at).toISOString(),to:new Date(r.as_of).toISOString(),localDate:r.local_date,
  receiptCount:Number(r.receipt_count),receiptMinor:Number(r.receipt_minor),creditReceiptMinor:Number(r.credit_receipt),
  otherReceiptMinor:Number(r.receipt_minor)-Number(r.credit_receipt),
  returnCount:Number(r.return_count),returnRecoveryMinor:Number(r.recovery),creditNoteRecoveryMinor:Number(r.credit_recovery),
  otherRecoveryMinor:Number(r.recovery)-Number(r.credit_recovery),
  creditPaymentCount:Number(r.payment_count),creditPaymentMinor:Number(r.payment_minor),
  openOrderCount:Number(r.open_count),overdueOrderCount:Number(r.overdue_count),undatedOrderCount:Number(r.undated_count)};
 if(Number(r.invalid)!==0||!validSupplierProcurementActivity(v,{businessId,branchId,accountId:supplierId,currencyCode:r.currency_code}))
  throw new ReportError("Supplier activity could not be reconciled","SUPPLIER_ACTIVITY_INTEGRITY",409);
 return v;
}
