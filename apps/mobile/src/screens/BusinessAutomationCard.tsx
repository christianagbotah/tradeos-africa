import {useCallback,useEffect,useRef,useState} from "react";
import {StyleSheet,Text,View} from "react-native";
import type {MerchantAutomationView,MerchantAutomationConfigUpdate,MerchantAutomationRun,MerchantAlertThreshold} from "@tradeos/contracts";
import type {MobileApiClient} from "../api-client";
import {Card} from "../components/Card";
import {Button} from "../components/Button";
import {Banner} from "../components/Banner";
import {colors,spacing,typography} from "../theme";
type Props={api:Pick<MobileApiClient,"getMerchantAutomation"|"saveMerchantAutomation"|"proposeMerchantAutomation"|"decideMerchantAutomation">;userId:string;businessId:string;branchId:string;online:boolean};
const thresholds:MerchantAlertThreshold[]=["MEDIUM","HIGH","CRITICAL"];
export function BusinessAutomationCard({api,userId,businessId,branchId,online}:Props){
 const [view,setView]=useState<MerchantAutomationView|null>(null),[draft,setDraft]=useState<MerchantAutomationConfigUpdate|null>(null);
 const [busy,setBusy]=useState(false),[error,setError]=useState(""),[message,setMessage]=useState("");
 const [review,setReview]=useState<{run:MerchantAutomationRun;decision:"APPROVE"|"REJECT"}|null>(null),[saveReview,setSaveReview]=useState(false);
 const live=useRef(false),lock=useRef(false),seq=useRef(0);
 const apply=useCallback((data:MerchantAutomationView)=>{
  if(data.businessId!==businessId||data.branchId!==branchId||!Array.isArray(data.pending)||!Array.isArray(data.recent)||data.pending.length>50||data.recent.length>25||
   (data.policy&&(data.policy.businessId!==businessId||data.policy.branchId!==branchId||data.policy.approvalRole!=="OWNER"||!thresholds.includes(data.policy.minSeverity)||typeof data.policy.enabled!=="boolean"||!Number.isSafeInteger(data.policy.policyVersion)))||
   data.pending.some(r=>!r||r.state!=="WAITING_APPROVAL"||r.policyVersion!==data.policy?.policyVersion||typeof r.id!=="string"||typeof r.title!=="string"||typeof r.summary!=="string"))throw Error("Unverified approval data");
  setView(data);setDraft({enabled:data.policy?.enabled??false,minSeverity:data.policy?.minSeverity??"HIGH",expectedVersion:data.policy?.policyVersion??null});
 },[businessId,branchId]);
 const refresh=useCallback(async()=>{
  const n=++seq.current;setView(null);setDraft(null);setReview(null);setSaveReview(false);
  if(!online)return;
  const data=await api.getMerchantAutomation(userId,businessId,branchId);
  if(live.current&&n===seq.current)apply(data);
 },[api,userId,businessId,branchId,online,apply]);
 useEffect(()=>{live.current=true;void refresh().catch(()=>{if(live.current)setError("Could not verify automation settings.");});return()=>{live.current=false;++seq.current;};},[refresh]);
 async function run(fn:()=>Promise<void>){
  if(!online||lock.current||!live.current)return;lock.current=true;setBusy(true);setError("");setMessage("");
  try{await fn();}catch{if(live.current){setView(null);setDraft(null);setReview(null);setSaveReview(false);setError("Outcome not confirmed. Refresh before another action.");}}
  finally{lock.current=false;if(live.current)setBusy(false);}
 }
 async function save(){
  if(!draft||!saveReview)return;
  const data=await api.saveMerchantAutomation(userId,businessId,branchId,draft);
  if(live.current){apply(data);setSaveReview(false);setMessage("Policy saved. Previous pending proposals invalidated.");}
 }
 async function propose(){
  const data=await api.proposeMerchantAutomation(userId,businessId,branchId);
  if(live.current){apply(data);setMessage("Proposal list refreshed. No task approved automatically.");}
 }
 async function decide(){
  if(!review)return;const {run:proposal,decision}=review;
  const data=await api.decideMerchantAutomation(userId,businessId,branchId,proposal.id,decision);
  if(!live.current)return;
  if(data.id!==proposal.id||data.policyVersion!==proposal.policyVersion||data.state!==(decision==="APPROVE"?"SUCCEEDED":"REJECTED"))throw Error("Unverified outcome");
  await refresh();if(live.current)setMessage(decision==="APPROVE"?"Approval recorded. Refresh follow-up tasks.":"Proposal rejected.");
 }
 const blocked=busy||!online||!view||!draft;
 const dirty=!!draft&&(!view?.policy||draft.enabled!==view.policy.enabled||draft.minSeverity!==view.policy.minSeverity);
 return <Card style={styles.card}>
 <Text accessibilityRole="header" style={styles.heading}>Owner-approved automation</Text><Text style={styles.muted}>Prepare internal follow-up tasks only. No payments, stock changes or automatic approvals.</Text>
 <Button size="compact" variant="secondary" accessibilityLabel="Refresh automation settings" disabled={!online||busy} onPress={()=>void run(refresh)}>Refresh</Button>
 {!online?<Text style={styles.muted}>Connect to review approval settings.</Text>:null}
 {error?<Banner tone="warning" message={error}/>:null}{message?<Banner tone="info" message={message}/>:null}
 {online&&view&&draft?<><Text style={styles.muted}>Proposal policy: {view.policy?.enabled?"Enabled":"Disabled"}</Text>
 <Button variant={draft.enabled?"gold":"secondary"} size="compact" accessibilityLabel="Toggle preparation of proposals" disabled={blocked||saveReview||!!review} onPress={()=>setDraft({...draft,enabled:!draft.enabled})}>{draft.enabled?"Prepare proposals: on":"Prepare proposals: off"}</Button>
 <View style={styles.row}>{thresholds.map(t=><Button key={t} size="compact" variant={draft.minSeverity===t?"gold":"secondary"} accessibilityLabel={t+" minimum severity"} disabled={blocked||saveReview||!!review} onPress={()=>setDraft({...draft,minSeverity:t})}>{t}</Button>)}</View>
 {saveReview?<><Text style={styles.muted}>Save policy and invalidate previous pending proposals?</Text><View style={styles.row}><Button size="compact" accessibilityLabel="Confirm policy change" disabled={blocked} onPress={()=>void run(save)}>Confirm</Button><Button size="compact" variant="secondary" accessibilityLabel="Cancel policy change" disabled={busy} onPress={()=>setSaveReview(false)}>Cancel</Button></View></>:<View style={styles.row}><Button size="compact" accessibilityLabel="Review policy change" disabled={blocked||!dirty||!!review} onPress={()=>setSaveReview(true)}>Save policy</Button><Button size="compact" variant="secondary" accessibilityLabel="Check pending proposals" disabled={blocked||!view.policy?.enabled||dirty||!!review} onPress={()=>void run(propose)}>Check proposals</Button></View>}
 {view.effectiveness?<View style={styles.item}><Text style={styles.heading}>Last 30 days — recorded outcomes</Text><Text style={styles.muted}>{view.effectiveness.proposals} proposals · {view.effectiveness.approved} approved · {view.effectiveness.rejected} rejected</Text><Text style={styles.muted}>{view.effectiveness.automatedTasksCompleted} / {view.effectiveness.automatedTasksCreated} automated tasks done · {view.effectiveness.completionRate===null?"No completion sample":Math.round(view.effectiveness.completionRate*100)+"% completion"}</Text>{view.effectiveness.reviewFeedback?<Text style={styles.muted}>Completion feedback: {view.effectiveness.reviewFeedback.useful} useful · {view.effectiveness.reviewFeedback.notUseful} not useful · {view.effectiveness.reviewFeedback.unsure} unsure · {view.effectiveness.reviewFeedback.unrated} unrated. Current completed automated tasks only.</Text>:null}<Text style={styles.muted}>{view.effectiveness.manualTasksCreated} manual tasks excluded. Completion does not prove financial benefit or relevance.</Text></View>:null}
 <Text style={styles.heading}>Pending approvals: {view.pending.length}</Text>
 {view.pending.map(p=><View key={p.id} style={styles.item}><Text style={styles.heading}>{p.title}</Text><Text style={styles.muted}>{p.severity} · {p.summary}</Text>
 {review?.run.id===p.id?<><Text style={styles.muted}>{review.decision==="APPROVE"?"Approve this internal task only?":"Reject this proposal?"}</Text><View style={styles.row}><Button size="compact" accessibilityLabel="Confirm proposal decision" disabled={blocked} onPress={()=>void run(decide)}>Confirm</Button><Button size="compact" variant="secondary" accessibilityLabel="Cancel proposal decision" disabled={busy} onPress={()=>setReview(null)}>Cancel</Button></View></>:<View style={styles.row}><Button size="compact" accessibilityLabel={"Review approval for "+p.title} disabled={blocked||dirty||saveReview||!!review} onPress={()=>setReview({run:p,decision:"APPROVE"})}>Approve</Button><Button size="compact" variant="secondary" accessibilityLabel={"Review rejection for "+p.title} disabled={blocked||dirty||saveReview||!!review} onPress={()=>setReview({run:p,decision:"REJECT"})}>Reject</Button></View>}</View>)}
 </>:null}</Card>;
}
const styles=StyleSheet.create({card:{gap:spacing.s2},row:{flexDirection:"row",flexWrap:"wrap",gap:spacing.s2},heading:{fontSize:typography.supporting,fontWeight:typography.weightBold,color:colors.textStrong},muted:{fontSize:typography.meta,lineHeight:typography.metaLine,color:colors.textMuted},item:{gap:spacing.s2,paddingVertical:spacing.s2,borderTopWidth:1,borderColor:colors.border}});
