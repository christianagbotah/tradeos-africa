import type {FinancialSummaryReport} from "./reports.js";
export type FinancialMetricKey="netRevenue"|"grossProfit"|"operatingProfit"|"cashMovement"|"cashBalance"|"receivables"|"payables"|"inventory";
export const FINANCIAL_METRICS:ReadonlyArray<{key:FinancialMetricKey;label:string}>=[
 {key:"netRevenue",label:"Net revenue"},{key:"grossProfit",label:"Gross profit"},{key:"operatingProfit",label:"Operating profit"},
 {key:"cashMovement",label:"Cash movement"},{key:"cashBalance",label:"Cash balance"},{key:"receivables",label:"Receivables"},
 {key:"payables",label:"Payables"},{key:"inventory",label:"Inventory value"}
];
export interface MetricExplanation {
 key:FinancialMetricKey;label:string;valueMinor:number;previousMinor:number|null;deltaMinor:number|null;
 components:{label:string;valueMinor:number}[];definition:string;limitation:string;asOf:string;
}
/** Interpret the already authorized canonical report, never reconstruct a balance from an estimate.
 * All values are recorded report values. No secondary fetch, inferred causation or mutation.
 */
export function explainFinancialMetric(report:FinancialSummaryReport,key:FinancialMetricKey):MetricExplanation|null{
 const f=report.flow,p=report.position,prior=report.previousFlow,pp=report.previousPosition;
 const metric=FINANCIAL_METRICS.find(m=>m.key===key);if(!metric)return null;
 let valueMinor:number,previousMinor:number|null,definition:string,limitation:string;
 let asOf=report.period.to;
 let components:MetricExplanation["components"]=[];
 const component=(label:string,valueMinor:number)=>({label,valueMinor});
 switch(key){
 case "netRevenue":valueMinor=f.netRevenueMinor;previousMinor=prior.netRevenueMinor;
 components=[component("Gross revenue",f.grossRevenueMinor),component("Returns reversal",-f.returnsRevenueMinor)];
 definition="Recorded revenue after sales returns, excluding sales tax.";limitation="Revenue is not the same as cash collected.";break;
 case "grossProfit":valueMinor=f.grossProfitMinor;previousMinor=prior.grossProfitMinor;
 components=[component("Net revenue",f.netRevenueMinor),component("Net cost of goods sold",-f.netCogsMinor)];
 definition="Net revenue less the recorded cost of goods sold.";limitation="Does not deduct operating expenses; unrecorded costs are not included.";break;
 case "operatingProfit":valueMinor=f.operatingProfitMinor;previousMinor=prior.operatingProfitMinor;
 components=[component("Gross profit",f.grossProfitMinor),component("Operating expenses",-f.expenseMinor),component("Purchase return variance",f.purchaseReturnVarianceMinor)];
 definition="Gross profit less operating expenses, adjusted for purchase return variance.";limitation="Recorded trading result, not a statutory full income statement.";break;
 case "cashMovement":valueMinor=f.netCashMovementMinor;previousMinor=prior.netCashMovementMinor;
 components=[component("Cash inflows",f.cashInflowMinor),component("Cash outflows",-f.cashOutflowMinor)];
 definition="Recorded cash inflows less recorded cash outflows for the period.";limitation="Cash movement includes recorded non-sales movements and is not profit.";break;
 case "cashBalance":valueMinor=p.cashBalanceMinor;previousMinor=pp.cashBalanceMinor;
 definition="Recorded cash ledger balance at period end.";limitation="Not independent bank or mobile money confirmation; reconcile against statements.";break;
 case "receivables":valueMinor=p.receivablesMinor;previousMinor=pp.receivablesMinor;
 definition="Recorded unpaid customer obligations at period end.";limitation="Outstanding obligations are not guaranteed future cash receipts.";break;
 case "payables":valueMinor=p.payablesMinor;previousMinor=pp.payablesMinor;
 definition="Recorded unpaid supplier obligations at period end.";limitation="Verify supplier statements and due dates before settling.";break;
 case "inventory":valueMinor=p.inventoryValueMinor;previousMinor=null;asOf=p.inventorySnapshotAt;
 components=[component("Available stock value",p.inventoryAvailableValueMinor),component("Quarantined stock value",p.inventoryQuarantineValueMinor),component("Other stock value",p.inventoryOtherValueMinor)];
 definition="Current recorded stock valuation across inventory locations.";limitation="Current snapshot only, not a historical period-end value or expected resale proceeds.";break;
 default:return null;
 }
 if(!Number.isSafeInteger(valueMinor)||previousMinor!==null&&!Number.isSafeInteger(previousMinor)||!components.every(c=>Number.isSafeInteger(c.valueMinor))||!Number.isFinite(Date.parse(asOf)))return null;
 // Fail closed if the displayed arithmetic does not reconcile to the canonical total.
 if(components.length&&components.reduce((sum,c)=>sum+BigInt(c.valueMinor),0n)!==BigInt(valueMinor))return null;
 const delta=previousMinor===null?null:valueMinor-previousMinor;
 if(delta!==null&&!Number.isSafeInteger(delta))return null;
 return {key,label:metric.label,valueMinor,previousMinor,deltaMinor:delta,components,definition,limitation,asOf};
}
