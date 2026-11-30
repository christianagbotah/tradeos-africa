import {useEffect,useState} from "react";
import {Text,View} from "react-native";
import {formatMoney,validCustomerTradingActivity,validSupplierProcurementActivity,validAccountObligationOverview,type AccountObligationOverview,type AccountObligationKind} from "@tradeos/contracts";
import type {MobileApiClient} from "../api-client";
import {Button} from "../components/Button";
import {colors,spacing,typography} from "../theme";
type Props={api:Pick<MobileApiClient,"getAccountObligationOverview">;userId:string;businessId:string;branchId:string;kind:AccountObligationKind;id:string;revision:unknown;currencyCode:string;role:string;online:boolean};
export function AccountObligationSummary(props:Props){
 if(!props.online||!["OWNER","ADMIN","MANAGER","ACCOUNTANT"].includes(props.role))return null;
 return <ScopedOverview key={JSON.stringify([props.userId,props.businessId,props.branchId,props.kind,props.id,props.currencyCode,props.role])} {...props}/>;
}
function ScopedOverview({api,userId,businessId,branchId,kind,id,revision,currencyCode}:Props){
 const [result,setResult]=useState<{data:AccountObligationOverview;revision:unknown;nonce:number}|null>(null),[loading,setLoading]=useState(true),[nonce,setNonce]=useState(0);
 useEffect(()=>{
  let current=true;setLoading(true);setResult(null);
  void api.getAccountObligationOverview(userId,businessId,branchId,kind,id).then(data=>{
   if(current&&validAccountObligationOverview(data,businessId,branchId,kind,id,currencyCode))setResult({data,revision,nonce});
  }).catch(()=>{}).finally(()=>{if(current)setLoading(false);});
  return()=>{current=false;};
 },[api,userId,businessId,branchId,kind,id,currencyCode,revision,nonce]);
 const summary=result?.revision===revision&&result?.nonce===nonce?result.data:null;
 const activity=summary&&kind==="supplier"&&validSupplierProcurementActivity(summary.supplierActivity,summary)?summary.supplierActivity:null;
 const customerActivity=summary&&kind==="customer"&&validCustomerTradingActivity(summary.customerActivity,summary)?summary.customerActivity:null;
 return <View style={{gap:spacing.s1}} accessibilityLabel="Branch obligation overview">
  <Text style={{fontWeight:typography.weightBold,color:colors.textStrong}}>Branch obligation overview</Text>
  <Button size="compact" variant="secondary" accessibilityLabel="Refresh branch obligations" disabled={loading} onPress={()=>setNonce(n=>n+1)}>Refresh obligations</Button>
  {loading?<Text>Loading branch obligations…</Text>:summary?<><Text>Open ({summary.openCount}): {formatMoney(summary.openMinor,currencyCode)}</Text><Text>Past due ({summary.pastDueCount}): {formatMoney(summary.pastDueMinor,currencyCode)}</Text><Text>Due within 7 days ({summary.dueWithin7DaysCount}): {formatMoney(summary.dueWithin7DaysMinor,currencyCode)}</Text><Text>Due later ({summary.laterCount}): {formatMoney(summary.laterMinor,currencyCode)}</Text><Text style={{color:colors.textMuted,fontSize:typography.meta}}>All recorded open obligations for this branch at the last refresh. Not the business-wide balance or a payment instruction.</Text></>:<Text>Branch obligations could not be verified. Refresh to try again.</Text>}
  {!loading&&activity?<View style={{gap:spacing.s1,borderTopWidth:1,borderTopColor:colors.border,paddingTop:spacing.s2}}>
   <Text style={{fontWeight:typography.weightBold,color:colors.textStrong}}>Supplier activity · last 30 days</Text>
   <Text>Goods received ({activity.receiptCount}): {formatMoney(activity.receiptMinor,currencyCode)}</Text>
   <Text>On supplier credit: {formatMoney(activity.creditReceiptMinor,currencyCode)}</Text>
   <Text>Other settlement: {formatMoney(activity.otherReceiptMinor,currencyCode)}</Text>
   <Text>Recorded return recoveries ({activity.returnCount}): {formatMoney(activity.returnRecoveryMinor,currencyCode)}</Text>
   <Text>Payments against supplier credit ({activity.creditPaymentCount}): {formatMoney(activity.creditPaymentMinor,currencyCode)}</Text>
   <Text style={{color:colors.textMuted,fontSize:typography.meta}}>Separate recorded events, not net cash expenditure. {activity.from.slice(0,10)} – {activity.to.slice(0,10)} UTC.</Text>
   <Text style={{fontWeight:typography.weightBold,color:colors.textStrong}}>Current purchase orders</Text>
   <Text>Awaiting goods: {activity.openOrderCount} · Past expected date: {activity.overdueOrderCount} · No expected date: {activity.undatedOrderCount}</Text>
   {activity.overdueOrderCount>0?<Text>Review overdue orders before placing another order.</Text>:null}
   <Text style={{color:colors.textMuted,fontSize:typography.meta}}>Issued orders with unreceived quantities as of {activity.localDate}. Not a supplier reliability rating.</Text>
  </View>:!loading&&summary&&kind==="supplier"?<Text>Supplier activity could not be verified.</Text>:null}
  {!loading&&customerActivity?<View style={{gap:spacing.s1,borderTopWidth:1,borderTopColor:colors.border,paddingTop:spacing.s2}}>
   <Text style={{fontWeight:typography.weightBold,color:colors.textStrong}}>Customer activity · last 30 days</Text>
   <Text>Recorded sales ({customerActivity.salesCount}): {formatMoney(customerActivity.grossRevenueMinor,currencyCode)}</Text>
   <Text>Revenue reversed ({customerActivity.returnCount} returns): {formatMoney(customerActivity.revenueReversalMinor,currencyCode)}</Text>
   <Text>Net recorded sales: {formatMoney(customerActivity.netRevenueMinor,currencyCode)}</Text>
   <Text>Received against credit ({customerActivity.creditPaymentCount}): {formatMoney(customerActivity.creditPaymentMinor,currencyCode)}</Text>
   <Text style={{color:colors.textMuted,fontSize:typography.meta}}>Sales exclude tax; returns use their posting period and may relate to earlier sales. Collections are separate, not additional revenue. {customerActivity.from.slice(0,10)} – {customerActivity.to.slice(0,10)} UTC.</Text>
  </View>:!loading&&summary&&kind==="customer"?<Text>Customer activity could not be verified.</Text>:null}
 </View>;
}
