import {useEffect,useState} from "react";
import {Text,View} from "react-native";
import {formatMoney,validAccountObligationOverview,type AccountObligationOverview,type AccountObligationKind} from "@tradeos/contracts";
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
 return <View style={{gap:spacing.s1}} accessibilityLabel="Branch obligation overview">
  <Text style={{fontWeight:typography.weightBold,color:colors.textStrong}}>Branch obligation overview</Text>
  <Button size="compact" variant="secondary" accessibilityLabel="Refresh branch obligations" disabled={loading} onPress={()=>setNonce(n=>n+1)}>Refresh obligations</Button>
  {loading?<Text>Loading branch obligations…</Text>:summary?<><Text>Open ({summary.openCount}): {formatMoney(summary.openMinor,currencyCode)}</Text><Text>Past due ({summary.pastDueCount}): {formatMoney(summary.pastDueMinor,currencyCode)}</Text><Text>Due within 7 days ({summary.dueWithin7DaysCount}): {formatMoney(summary.dueWithin7DaysMinor,currencyCode)}</Text><Text>Due later ({summary.laterCount}): {formatMoney(summary.laterMinor,currencyCode)}</Text><Text style={{color:colors.textMuted,fontSize:typography.meta}}>All recorded open obligations for this branch at the last refresh. Not the business-wide balance or a payment instruction.</Text></>:<Text>Branch obligations could not be verified. Refresh to try again.</Text>}
 </View>;
}
