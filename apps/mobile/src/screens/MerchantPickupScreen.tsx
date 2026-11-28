import {useEffect,useRef,useState} from "react";
import {ScrollView,Text,View,StyleSheet} from "react-native";
import type {PickupRequest,PickupRequestList} from "@tradeos/contracts";
import type {MobileApiClient} from "../api-client";
import {Button} from "../components/Button";
import {Card} from "../components/Card";
import {Banner} from "../components/Banner";
import {colors,spacing,typography} from "../theme";
type Decision="ACKNOWLEDGED"|"DECLINED"|"RESERVE";
type Props={api:MobileApiClient;userId:string;businessId:string;branchId:string;role:string;online:boolean;onBack:()=>void};
const money=(n:number,c:string)=>(c==="GHS"?"₵":c+" ")+(n/100).toLocaleString("en-GH",{minimumFractionDigits:2,maximumFractionDigits:2});
const stateLabel={REQUESTED:"Awaiting review",ACKNOWLEDGED:"Acknowledged",DECLINED:"Declined",CANCELLED:"Cancelled",EXPIRED:"Expired",COMPLETED:"Collected"} as const;
export function MerchantPickupScreen({api,userId,businessId,branchId,role,online,onBack}:Props){
 const [data,setData]=useState<PickupRequestList|null>(null),[selected,setSelected]=useState<{request:PickupRequest;decision:Decision}|null>(null);
 const [busy,setBusy]=useState(false),[loading,setLoading]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const lock=useRef(false),generation=useRef(0),live=useRef(true),connected=useRef(online);connected.current=online;
 async function refresh(){
  if(!live.current||!connected.current||role!=="OWNER"||lock.current)return;
  const seq=++generation.current;setLoading(true);setError("");setSelected(null);
  try{const result=await api.listMerchantPickupRequests(userId,businessId,branchId);if(live.current&&seq===generation.current&&connected.current)setData(result);}
  catch(e){if(live.current&&seq===generation.current){setData(null);setError(e instanceof Error?e.message:"Inbox unavailable");}}
  finally{if(live.current&&seq===generation.current)setLoading(false);}
 }
 useEffect(()=>{live.current=true;setData(null);setSelected(null);if(online&&role==="OWNER")void refresh();return()=>{live.current=false;generation.current++;};},[api,userId,businessId,branchId,role,online]);
 async function confirm(){
  if(!selected||role!=="OWNER"||!connected.current||!live.current||lock.current)return;
  lock.current=true;const seq=++generation.current;setBusy(true);setError("");setNotice("");
  try{
   const result=await api.decideMerchantPickupRequest(userId,businessId,branchId,selected.request.id,selected.request.revision,selected.decision);
   if(!live.current||seq!==generation.current)return;
   setData(old=>old?{...old,requests:old.requests.map(r=>r.id===result.request.id?result.request:r)}:old);
   setNotice(result.request.stockReserved?"Stock held temporarily. No sale or payment posted.":"Decision recorded. No sale or payment posted.");setSelected(null);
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
   <Text style={styles.meta}>Expires {new Date(r.expiresAt).toLocaleString()}</Text>
   {r.stockReserved&&r.stockHoldExpiresAt?<Banner tone="info" message={"Stock held until "+new Date(r.stockHoldExpiresAt).toLocaleString()}/>:r.stockHoldExpiresAt?<Text style={styles.meta}>Stock hold ended</Text>:null}
   {r.lines.map(l=><Text key={l.unitId} style={styles.name}>{l.name} · {l.unitLabel} × {l.quantity}</Text>)}
   <View style={styles.actions}>
    {r.state==="REQUESTED"?<Button variant="primary" size="compact" disabled={busy||loading} accessibilityLabel={"Acknowledge "+r.id.slice(0,8)} onPress={()=>setSelected({request:r,decision:"ACKNOWLEDGED"})}>Acknowledge</Button>:null}
    {data.stockHoldsEnabled&&r.state==="ACKNOWLEDGED"&&!r.stockHoldExpiresAt?<Button size="compact" disabled={busy||loading} accessibilityLabel={"Hold stock "+r.id.slice(0,8)} onPress={()=>setSelected({request:r,decision:"RESERVE"})}>Hold stock</Button>:null}
    {["REQUESTED","ACKNOWLEDGED"].includes(r.state)?<Button variant="secondary" size="compact" disabled={busy||loading} accessibilityLabel={"Decline "+r.id.slice(0,8)} onPress={()=>setSelected({request:r,decision:"DECLINED"})}>Decline</Button>:null}
   </View>
  </Card>):data&&!loading?<Text style={styles.meta}>No customer requests.</Text>:null}
  {selected?<Card padding="comfortable"><Text style={styles.heading}>{selected.decision==="RESERVE"?"Hold tracked stock for up to 30 minutes?":selected.decision==="DECLINED"?"Decline this request?":"Acknowledge this request?"}</Text><Text style={styles.meta}>Request {selected.request.id.slice(0,8)}. This does not confirm payment or a completed sale.</Text>
   <Button disabled={busy} loading={busy} accessibilityLabel="Confirm pickup decision" onPress={()=>void confirm()}>Confirm decision</Button>
   <Button variant="secondary" disabled={busy} accessibilityLabel="Cancel decision" onPress={()=>setSelected(null)}>Cancel</Button></Card>:null}
  </>}
  {error?<Banner tone="danger" message={error}/>:null}{notice?<Banner tone="info" message={notice}/>:null}
 </ScrollView>;
}
const styles=StyleSheet.create({canvas:{flex:1,backgroundColor:colors.canvas},content:{padding:spacing.s4,gap:spacing.s3,paddingBottom:spacing.s8},title:{fontSize:typography.page,fontWeight:typography.weightHeavy,color:colors.textStrong},heading:{fontSize:typography.section,fontWeight:typography.weightBold,color:colors.textStrong},name:{fontSize:typography.supporting,fontWeight:typography.weightBold,color:colors.textStrong},meta:{fontSize:typography.meta,color:colors.textMuted},actions:{flexDirection:"row",flexWrap:"wrap",gap:spacing.s2}});
