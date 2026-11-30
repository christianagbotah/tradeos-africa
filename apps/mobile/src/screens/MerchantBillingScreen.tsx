import {useCallback,useEffect,useRef,useState} from "react";
import {ActivityIndicator,ScrollView,StyleSheet,Text,View} from "react-native";
import {formatMoney,validMerchantBillingOverview,type MerchantBillingOverview} from "@tradeos/contracts";
import type {MobileApiClient} from "../api-client";
import {Card} from "../components/Card";
import {Button} from "../components/Button";
import {Banner} from "../components/Banner";
import {colors,spacing,typography} from "../theme";
type Props={api:Pick<MobileApiClient,"getMerchantBillingOverview">;userId:string;businessId:string;role:string;online:boolean;onBack:()=>void};
const roles=new Set(["OWNER","ADMIN","ACCOUNTANT"]);
const status=(s:string)=>s.replaceAll("_"," ").toLowerCase().replace(/^./,c=>c.toUpperCase());
const date=(s:string|null)=>s?s.slice(0,10):"—";
export function MerchantBillingScreen({api,userId,businessId,role,online,onBack}:Props){
 const allowed=roles.has(role);
 const [data,setData]=useState<MerchantBillingOverview|null>(null),[loading,setLoading]=useState(false),[error,setError]=useState(false);
 const generation=useRef(0);
 const refresh=useCallback(async()=>{
  const n=++generation.current;setData(null);setLoading(false);setError(false);
  if(!online||!allowed)return;
  setLoading(true);
  try{
   const response=await api.getMerchantBillingOverview(userId,businessId);
   if(n!==generation.current)return;
   if(!validMerchantBillingOverview(response,businessId))throw Error("Invalid billing scope");
   setData(response);
  }catch{if(n===generation.current)setError(true);}
  finally{if(n===generation.current)setLoading(false);}
 },[api,userId,businessId,allowed,online]);
 useEffect(()=>{void refresh();return()=>{++generation.current;}},[refresh]);
 const current=online&&allowed&&data&&validMerchantBillingOverview(data,businessId)?data:null;
 return <ScrollView contentContainerStyle={styles.page}>
  <View style={styles.row}><Text accessibilityRole="header" style={styles.heading}>Subscription &amp; billing</Text><Button variant="secondary" size="compact" accessibilityLabel="Back to settings" onPress={onBack}>Back</Button></View>
  <Text style={styles.muted}>Business-wide billing, separate from branch sales and cashbook.</Text>
  {!allowed?<Banner tone="warning" message="Only owners, administrators and accountants can view billing."/>:!online?<Banner tone="info" message="Connect to view subscription billing. Offline sales are unaffected."/>:<>
   <Button variant="secondary" accessibilityLabel="Refresh billing history" disabled={loading} onPress={()=>void refresh()}>Refresh billing</Button>
   {loading?<ActivityIndicator accessibilityLabel="Loading subscription billing" color={colors.midnight}/>:error?<Banner tone="warning" message="Billing records could not be verified. Refresh to try again."/>:current?<>
    {current.subscription?<Card style={styles.card}><Text style={styles.muted}>Current or most recent plan · {status(current.subscription.status)}</Text><Text style={styles.heading}>{current.subscription.planName}</Text>
     <Text style={styles.money}>{formatMoney(current.subscription.planAmountMinor,current.subscription.currencyCode)}</Text><Text style={styles.muted}>Current catalog price · {status(current.subscription.billingInterval)}</Text>
     <Text>Period {date(current.subscription.currentPeriodStartsAt)} – {date(current.subscription.currentPeriodEndsAt)} (UTC)</Text>
     {current.subscription.trialEndsAt&&<Text>Trial ends {date(current.subscription.trialEndsAt)} (UTC)</Text>}
     {current.subscription.cancelAtPeriodEnd&&<Banner tone="info" message="Cancellation at period end is recorded."/>}
    </Card>:<Card><Text>No subscription plan assigned.</Text></Card>}
    <Text accessibilityRole="header" style={styles.heading}>Invoices</Text>
    {current.invoices.length===0&&<Card><Text>No issued invoices yet.</Text></Card>}
    {current.invoices.map(i=><Card key={i.id} style={styles.card}><View style={styles.row}><Text style={styles.heading}>{i.invoiceNumber}</Text><Text style={styles.muted}>{status(i.status)}</Text></View>
     <Text style={styles.money}>{formatMoney(i.totalMinor,i.currencyCode)}</Text><Text style={styles.muted}>Period {date(i.periodStart)} – {date(i.periodEnd)} · Due {date(i.dueAt)} (UTC)</Text>
     <Text>Net recorded paid: {formatMoney(i.amountPaidMinor,i.currencyCode)}</Text>
     <Text>Collectible balance: {formatMoney(i.outstandingMinor,i.currencyCode)}</Text>
    </Card>)}
    {current.invoiceHistoryLimited&&<Text style={styles.muted}>Showing the 20 most recent invoices only.</Text>}
    <Text accessibilityRole="header" style={styles.heading}>Recorded payments</Text>
    {current.payments.length===0&&<Card><Text>No recorded payments yet.</Text></Card>}
    {current.payments.map(p=><Card key={p.id} style={styles.card}><Text style={styles.heading}>{p.invoiceNumber}</Text><Text style={styles.money}>{formatMoney(p.amountMinor,p.currencyCode)}</Text><Text style={styles.muted}>{status(p.status)} · {p.method} · {p.provider}</Text><Text style={styles.muted}>Received {date(p.receivedAt)} (UTC) · original payment amount.</Text><Text>Completed refunds: {formatMoney(p.refundedMinor,p.currencyCode)}</Text><Text>Net collected: {formatMoney(p.netCollectedMinor,p.currencyCode)}</Text>{p.pendingRefundCount>0&&<Text style={styles.muted}>{p.pendingRefundCount} pending refund requests, not yet deducted.</Text>}</Card>)}
    {current.paymentHistoryLimited&&<Text style={styles.muted}>Showing the 20 most recent payments only.</Text>}
    <Text style={styles.muted}>{current.notice} This native screen is read-only. Use the authorized web billing workspace for eligible payment checkout.</Text>
    <Text style={styles.muted}>Updated {new Date(current.generatedAt).toLocaleString()}</Text>
   </>:<Text style={styles.muted}>No verified billing records yet.</Text>}
  </>}
 </ScrollView>;
}
const styles=StyleSheet.create({page:{flexGrow:1,padding:spacing.s3,gap:spacing.s3,paddingBottom:spacing.s6,backgroundColor:colors.canvas},card:{gap:spacing.s2},row:{flexDirection:"row",alignItems:"center",justifyContent:"space-between",flexWrap:"wrap",gap:spacing.s2},heading:{fontSize:typography.supporting,fontWeight:typography.weightBold,color:colors.textStrong},money:{fontSize:typography.section,fontWeight:typography.weightHeavy,color:colors.textStrong},muted:{fontSize:typography.meta,lineHeight:typography.metaLine,color:colors.textMuted}});
