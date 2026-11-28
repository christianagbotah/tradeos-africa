import {useEffect,useRef,useState} from "react";
import {ScrollView,Text,TextInput,View,StyleSheet} from "react-native";
import {pickupCashMinor,type PickupRequest,type PickupRequestList} from "@tradeos/contracts";
import type {MobileApiClient} from "../api-client";
import {Button} from "../components/Button";
import {Card} from "../components/Card";
import {Banner} from "../components/Banner";
import {PdfDeliveryPanel} from "./PdfDeliveryPanel";
import {colors,spacing,typography} from "../theme";
type Decision="ACKNOWLEDGED"|"DECLINED"|"RESERVE"|"COMPLETE_CASH";
type Props={api:MobileApiClient;userId:string;businessId:string;branchId:string;role:string;online:boolean;onBack:()=>void};
const money=(n:number,c:string)=>(c==="GHS"?"₵":c+" ")+(n/100).toLocaleString("en-GH",{minimumFractionDigits:2,maximumFractionDigits:2});
const stateLabel={REQUESTED:"Awaiting review",ACKNOWLEDGED:"Acknowledged",DECLINED:"Declined",CANCELLED:"Cancelled",EXPIRED:"Expired",COMPLETED:"Collected"} as const;
export function MerchantPickupScreen({api,userId,businessId,branchId,role,online,onBack}:Props){
 const [data,setData]=useState<PickupRequestList|null>(null),[selected,setSelected]=useState<{request:PickupRequest;decision:Decision}|null>(null);
 const [busy,setBusy]=useState(false),[loading,setLoading]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const [receipt,setReceipt]=useState<string|null>(null);
 const [cash,setCash]=useState("");const cashValid=selected?.decision==="COMPLETE_CASH"&&pickupCashMinor(cash)===selected.request.subtotalMinor;
 const lock=useRef(false),generation=useRef(0),live=useRef(true),connected=useRef(online);connected.current=online;
 async function refresh(){
  if(!live.current||!connected.current||role!=="OWNER"||lock.current)return;
  const seq=++generation.current;setLoading(true);setError("");setSelected(null);
  try{const result=await api.listMerchantPickupRequests(userId,businessId,branchId);if(live.current&&seq===generation.current&&connected.current)setData(result);}
  catch(e){if(live.current&&seq===generation.current){setData(null);setError(e instanceof Error?e.message:"Inbox unavailable");}}
  finally{if(live.current&&seq===generation.current)setLoading(false);}
 }
 useEffect(()=>{live.current=true;setData(null);setSelected(null);setReceipt(null);if(online&&role==="OWNER")void refresh();return()=>{live.current=false;generation.current++;};},[api,userId,businessId,branchId,role,online]);
 async function confirm(){
  if(!selected||role!=="OWNER"||!connected.current||!live.current||lock.current)return;
  if(selected.decision==="COMPLETE_CASH"&&!cashValid){setError("Enter the exact cash received.");return;}
  lock.current=true;const seq=++generation.current;setBusy(true);setError("");setNotice("");
  try{
   const result=selected.decision==="COMPLETE_CASH"?await api.completeMerchantPickupCash(userId,businessId,branchId,selected.request.id,selected.request.revision,selected.request.subtotalMinor,pickupCashMinor(cash)!):await api.decideMerchantPickupRequest(userId,businessId,branchId,selected.request.id,selected.request.revision,selected.decision);
   if(!live.current||seq!==generation.current)return;
   setData(old=>old?{...old,requests:old.requests.map(r=>r.id===result.request.id?result.request:r)}:old);
   setCash("");setNotice(result.request.state==="COMPLETED"?"Cash collection recorded in POS. Receipt "+(result.saleId?.slice(0,8).toUpperCase()??"available in sales history")+".":result.request.stockReserved?"Stock held temporarily. No sale or payment posted.":"Decision recorded. No sale or payment posted.");setSelected(null);
  }catch(e){if(live.current&&seq===generation.current)setError(e instanceof Error?e.message:"Decision not verified. Refresh before retrying.");}
  finally{lock.current=false;if(live.current){setBusy(false);if(seq===generation.current)setLoading(false);}}
 }
 return <ScrollView style={styles.canvas} contentContainerStyle={styles.content}>
  <Button variant="ghost" size="compact" accessibilityLabel="Back to more" onPress={onBack}>← Back</Button>
  <Text style={styles.title}>Pickup requests</Text>
  <Banner tone="info" message="Review requests for the selected branch. A stock hold is temporary and does not post a sale or payment."/>
  {role!=="OWNER"?<Banner tone="warning" message="Business owner access required."/>:!online?<Banner tone="warning" message="Connect to review current requests."/>:<>
  <Button variant="secondary" disabled={busy} loading={loading} accessibilityLabel="Refresh pickup inbox" onPress={()=>void refresh()}>Refresh inbox</Button>
  {data?.requests.length?data.requests.map(r=><Card key={r.id} padding="comfortable">
   <Text style={styles.heading}>{stateLabel[r.state]}</Text>
   <Text style={styles.name}>Request {r.id.slice(0,8)} · {money(r.subtotalMinor,r.currencyCode)}</Text>
   {r.state==="COMPLETED"&&r.collection?<Text style={styles.meta}>Cash collection recorded: {money(r.collection.amountMinor,r.currencyCode)}</Text>:<Text style={styles.meta}>Expires {new Date(r.expiresAt).toLocaleString()}</Text>}
   {r.stockReserved&&r.stockHoldExpiresAt?<Banner tone="info" message={"Stock held until "+new Date(r.stockHoldExpiresAt).toLocaleString()}/>:r.stockHoldExpiresAt&&r.state!=="COMPLETED"?<Text style={styles.meta}>Stock hold ended</Text>:null}
   {r.lines.map(l=><Text key={l.unitId} style={styles.name}>{l.name} · {l.unitLabel} × {l.quantity}</Text>)}
   <View style={styles.actions}>
    {r.state==="COMPLETED"&&r.merchantSaleId?<Button variant="secondary" size="compact" accessibilityLabel={"Receipt for "+r.id.slice(0,8)} onPress={()=>setReceipt(old=>old===r.id?null:r.id)}>{receipt===r.id?"Hide receipt":"View receipt"}</Button>:null}
    {data.cashCollectionEnabled&&r.state==="ACKNOWLEDGED"&&r.stockReserved&&r.subtotalMinor>0?<Button size="compact" disabled={busy||loading} accessibilityLabel="Record cash collection" onPress={()=>{setCash("");setSelected({request:r,decision:"COMPLETE_CASH"});}}>Record cash collection</Button>:null}
    {r.state==="REQUESTED"?<Button variant="primary" size="compact" disabled={busy||loading} accessibilityLabel={"Acknowledge "+r.id.slice(0,8)} onPress={()=>setSelected({request:r,decision:"ACKNOWLEDGED"})}>Acknowledge</Button>:null}
    {data.stockHoldsEnabled&&r.state==="ACKNOWLEDGED"&&!r.stockHoldExpiresAt?<Button size="compact" disabled={busy||loading} accessibilityLabel={"Hold stock "+r.id.slice(0,8)} onPress={()=>setSelected({request:r,decision:"RESERVE"})}>Hold stock</Button>:null}
    {["REQUESTED","ACKNOWLEDGED"].includes(r.state)?<Button variant="secondary" size="compact" disabled={busy||loading} accessibilityLabel={"Decline "+r.id.slice(0,8)} onPress={()=>setSelected({request:r,decision:"DECLINED"})}>Decline</Button>:null}
   </View>
   {receipt===r.id&&r.state==="COMPLETED"&&r.merchantSaleId?<><Text style={styles.meta} selectable>Receipt {r.merchantSaleId.slice(0,8).toUpperCase()}</Text><PdfDeliveryPanel key={r.merchantSaleId} api={api} kind="receipt" businessId={businessId} branchId={branchId} id={r.merchantSaleId} online={online}/></>:null}
  </Card>):data&&!loading?<Text style={styles.meta}>No customer requests.</Text>:null}
  {selected?<Card padding="comfortable"><Text style={styles.heading}>{selected.decision==="COMPLETE_CASH"?"Confirm cash physically received":selected.decision==="RESERVE"?"Hold tracked stock for up to 30 minutes?":selected.decision==="DECLINED"?"Decline this request?":"Acknowledge this request?"}</Text><Text style={styles.meta}>Request {selected.request.id.slice(0,8)}. {selected.decision==="COMPLETE_CASH"?"This records cash already received and posts a POS sale only after final stock and price checks. No electronic payment.":"This does not confirm payment or a completed sale."}</Text>
   {selected.decision==="COMPLETE_CASH"?<><Text style={styles.name}>Amount due: {money(selected.request.subtotalMinor,selected.request.currencyCode)}</Text><TextInput accessibilityLabel="Cash received" keyboardType="decimal-pad" value={cash} onChangeText={setCash} editable={!busy} placeholder="Cash received" style={styles.cashInput}/></>:null}
   <Button disabled={busy||(selected.decision==="COMPLETE_CASH"&&!cashValid)} loading={busy} accessibilityLabel={selected.decision==="COMPLETE_CASH"?"Confirm received cash and post sale":"Confirm pickup decision"} onPress={()=>void confirm()}>{selected.decision==="COMPLETE_CASH"?"Confirm received cash and post sale":"Confirm decision"}</Button>
   <Button variant="secondary" disabled={busy} accessibilityLabel="Cancel decision" onPress={()=>setSelected(null)}>Cancel</Button></Card>:null}
  </>}
  {error?<Banner tone="danger" message={error}/>:null}{notice?<Banner tone="info" message={notice}/>:null}
 </ScrollView>;
}
const styles=StyleSheet.create({canvas:{flex:1,backgroundColor:colors.canvas},content:{padding:spacing.s4,gap:spacing.s3,paddingBottom:spacing.s8},title:{fontSize:typography.page,fontWeight:typography.weightHeavy,color:colors.textStrong},heading:{fontSize:typography.section,fontWeight:typography.weightBold,color:colors.textStrong},name:{fontSize:typography.supporting,fontWeight:typography.weightBold,color:colors.textStrong},meta:{fontSize:typography.meta,color:colors.textMuted},cashInput:{borderWidth:1,borderColor:colors.border,borderRadius:8,padding:12,color:colors.textStrong,fontSize:typography.body},actions:{flexDirection:"row",flexWrap:"wrap",gap:spacing.s2}});
