import {useCallback,useEffect,useRef,useState} from "react";
import {StyleSheet,Text,View} from "react-native";
import {BUSINESS_REVIEW_OUTCOMES,type BusinessReviewOutcome} from "@tradeos/contracts";
import type {BusinessActionItem,BusinessActionListResponse,BusinessActionState,BusinessActionExplanation} from "@tradeos/contracts";
import type {MobileApiClient} from "../api-client";
import {Card} from "../components/Card";
import {Button} from "../components/Button";
import {Banner} from "../components/Banner";
import {colors,spacing,typography} from "../theme";
type Props={api:Pick<MobileApiClient,"getBusinessActions"|"generateBusinessActions"|"updateBusinessAction"|"explainBusinessAction">;userId:string;businessId:string;branchId:string;online:boolean};
const states=["OPEN","DONE","SNOOZED","CANCELED"];
export function validTask(a:unknown,b:string,br:string):a is BusinessActionItem{
 if(!a||typeof a!=="object")return false;
 const t=a as BusinessActionItem;
 return t.businessId===b&&t.branchId===br&&typeof t.id==="string"&&typeof t.title==="string"&&typeof t.reason==="string"&&states.includes(t.state)&&Number.isFinite(Date.parse(t.updatedAt));
}
export function BusinessTasksCard({api,userId,businessId,branchId,online}:Props){
 const [items,setItems]=useState<BusinessActionItem[]>([]),[ready,setReady]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(""),[message,setMessage]=useState("");
 const [confirm,setConfirm]=useState<{task:BusinessActionItem;state:BusinessActionState;outcome?:BusinessReviewOutcome}|null>(null);
 const [explanation,setExplanation]=useState<BusinessActionExplanation|null>(null);
 const live=useRef(false),lock=useRef(false),generation=useRef(0);
 const apply=useCallback((result:BusinessActionListResponse)=>{
  if(result.businessId!==businessId||result.branchId!==branchId||!Array.isArray(result.items)||result.items.length>100||!result.items.every(t=>validTask(t,businessId,branchId)))throw Error("Unverified task history.");
  setItems(result.items);setReady(true);
 },[businessId,branchId]);
 const refresh=useCallback(async()=>{
  const n=++generation.current;setReady(false);setItems([]);setConfirm(null);setExplanation(null);
  if(!online)return;
  const result=await api.getBusinessActions(userId,businessId,branchId);
  if(live.current&&n===generation.current)apply(result);
 },[api,userId,businessId,branchId,online,apply]);
 useEffect(()=>{live.current=true;void refresh().catch(()=>{if(live.current)setError("Unable to verify tasks.");});return()=>{live.current=false;++generation.current;}},[refresh]);
 async function run(operation:()=>Promise<void>){
  if(!online||lock.current||!live.current)return;lock.current=true;setBusy(true);setError("");setMessage("");
  try{await operation();}catch{if(live.current){setReady(false);setConfirm(null);setExplanation(null);setError("Task outcome not confirmed. Refresh before another action.");}}
  finally{lock.current=false;if(live.current)setBusy(false);}
 }
 async function generate(){
  const result=await api.generateBusinessActions(userId,businessId,branchId);
  if(live.current){apply(result);setMessage("Follow-up tasks refreshed. No money or inventory was changed.");}
 }
 async function update(){
  if(!confirm)return;const {task,state,outcome}=confirm;
  const result=await api.updateBusinessAction(userId,businessId,branchId,task,state,outcome);
  if(!live.current)return;
  if(!validTask(result,businessId,branchId)||result.id!==task.id||result.state!==state)throw Error("Unverified task update.");
  await refresh();if(live.current)setMessage("Task status updated.");
 }
 async function explain(task:BusinessActionItem){
  const result=await api.explainBusinessAction(userId,businessId,branchId,task.id);
  if(!live.current)return;
  if(result.businessId!==businessId||result.branchId!==branchId||result.actionId!==task.id||typeof result.recordedReason!=="string")throw Error("Unverified task source.");
  setExplanation(result);
 }
 const disabled=!online||busy||!ready;
 return <Card style={styles.card}>
  <Text accessibilityRole="header" style={styles.heading}>Business follow-up tasks</Text>
  <Text style={styles.muted}>Review internal tasks. These actions do not post payments or change stock.</Text>
  <View style={styles.row}><Button size="compact" variant="secondary" accessibilityLabel="Refresh task history" disabled={!online||busy} onPress={()=>void run(refresh)}>Refresh</Button><Button size="compact" accessibilityLabel="Create tasks from current alerts" disabled={disabled||!!confirm} onPress={()=>void run(generate)}>Create tasks</Button></View>
  {!online?<Text style={styles.muted}>Connect to review tasks. POS remains available offline.</Text>:null}
  {error?<Banner tone="warning" message={error}/>:null}{message?<Banner tone="info" message={message}/>:null}
  {online&&ready?items.length?items.map(task=><View key={task.id} style={styles.task}><Text style={styles.heading}>{task.title}</Text><Text style={styles.muted}>{task.state} · {task.reason}</Text>{task.reviewPriority?.basis==="RECENT_LOW_USEFULNESS"?<Text style={styles.muted}>Review order adjusted: {task.reviewPriority.notUseful} of {task.reviewPriority.reviewed} recent similar reviewed alerts rated not useful. Still requires review.</Text>:null}
   <View style={styles.row}>{(task.state==="OPEN"||task.state==="SNOOZED")?<Button size="compact" variant="secondary" accessibilityLabel={"Mark "+task.title+" done"} disabled={disabled||!!confirm} onPress={()=>setConfirm({task,state:"DONE"})}>Done</Button>:null}
   {task.state==="OPEN"?<Button size="compact" variant="secondary" accessibilityLabel={"Snooze "+task.title} disabled={disabled||!!confirm} onPress={()=>setConfirm({task,state:"SNOOZED"})}>Snooze</Button>:<Button size="compact" variant="secondary" accessibilityLabel={"Reopen "+task.title} disabled={disabled||!!confirm} onPress={()=>setConfirm({task,state:"OPEN"})}>Reopen</Button>}
   <Button size="compact" variant="secondary" accessibilityLabel={"Explain "+task.title} disabled={disabled||!!confirm} onPress={()=>explanation?.actionId===task.id?setExplanation(null):void run(()=>explain(task))}>{explanation?.actionId===task.id?"Hide":"Why?"}</Button></View>
   {explanation?.actionId===task.id?<Text style={styles.muted}>{explanation.origin==="APPROVED_AUTOMATION"?"Owner-approved automation":explanation.origin==="ALERT"?"Recorded business alert":"Source unavailable"} · {explanation.recordedReason}</Text>:null}
   {confirm?.task.id===task.id?<><Text style={styles.muted}>Change this internal task to {confirm.state}?</Text>{confirm.state==="DONE"?<><Text style={styles.muted}>Was this follow-up useful? Optional feedback.</Text><View style={styles.row}>{BUSINESS_REVIEW_OUTCOMES.map(outcome=><Button key={outcome} size="compact" variant={confirm.outcome===outcome?"gold":"secondary"} accessibilityLabel={"Review "+outcome.toLowerCase().replaceAll("_"," ")} disabled={busy} onPress={()=>setConfirm({...confirm,outcome})}>{outcome==="USEFUL"?"Useful":outcome==="NOT_USEFUL"?"Not useful":"Unsure"}</Button>)}</View></>:null}<View style={styles.row}><Button size="compact" accessibilityLabel="Confirm task status change" disabled={disabled} onPress={()=>void run(update)}>Confirm</Button><Button size="compact" variant="secondary" accessibilityLabel="Keep task unchanged" disabled={busy} onPress={()=>setConfirm(null)}>Cancel</Button></View></>:null}
  </View>):<Text style={styles.muted}>No follow-up tasks yet.</Text>:null}
 </Card>;
}
const styles=StyleSheet.create({card:{gap:spacing.s2},row:{flexDirection:"row",flexWrap:"wrap",gap:spacing.s2},heading:{fontSize:typography.supporting,fontWeight:typography.weightBold,color:colors.textStrong},muted:{fontSize:typography.meta,lineHeight:typography.metaLine,color:colors.textMuted},task:{gap:spacing.s2,paddingVertical:spacing.s2,borderTopWidth:1,borderColor:colors.border}});
