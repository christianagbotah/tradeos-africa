import {useEffect,useRef,useState} from "react";
import {StyleSheet,Text,View} from "react-native";
import type {SyncReviewResponse} from "@tradeos/contracts";
import type {MobileApiClient} from "../api-client";
import {Card} from "../components/Card";
import {Button} from "../components/Button";
import {colors,spacing,typography} from "../theme";
type Props={api:Pick<MobileApiClient,"getSyncReview">;userId:string;businessId:string;branchId:string;online:boolean};
export function SyncReviewCard({api,userId,businessId,branchId,online}:Props){
 const [open,setOpen]=useState(false),[busy,setBusy]=useState(false),[data,setData]=useState<SyncReviewResponse|null>(null),[error,setError]=useState(false);
 const generation=useRef(0);
 useEffect(()=>()=>{++generation.current;},[]);
 async function refresh(){
  if(!online)return;const n=++generation.current;setBusy(true);setData(null);setError(false);
  try{const result=await api.getSyncReview(userId,businessId,branchId);
   if(n!==generation.current)return;
   if(result.businessId!==businessId||result.branchId!==branchId||result.canReplay!==false||!Number.isSafeInteger(result.pendingCount)||result.pendingCount<0||!Array.isArray(result.items)||result.items.length>50||!result.items.every(r=>r.disposition==="REVIEW_REQUIRED"&&typeof r.id==="string"&&typeof r.mutationType==="string"&&Number.isFinite(Date.parse(r.receivedAt))))throw Error("Unverified review");
   setData(result);
  }catch{if(n===generation.current)setError(true);}finally{if(n===generation.current)setBusy(false);}
 }
 const current=online&&open?data:null;
 return <Card style={styles.card}><Text accessibilityRole="header" style={styles.heading}>Offline receipt review</Text>
 <Button variant="secondary" size="compact" accessibilityLabel={open?"Hide unresolved receipts":"Review unresolved server receipts"} onPress={()=>{if(open){++generation.current;setOpen(false);setData(null);setBusy(false);}else{setOpen(true);void refresh();}}}>{open?"Hide review":"Review server receipts"}</Button>
 {open?<><Text style={styles.muted}>Server receipts only. Never repost an unresolved transaction. Your local queue may contain other pending work.</Text>
 <Button variant="secondary" size="compact" accessibilityLabel="Refresh server receipts" disabled={!online||busy} onPress={()=>void refresh()}>Refresh</Button>
 {!online?<Text style={styles.muted}>Connect to review receipts.</Text>:busy?<Text style={styles.muted}>Loading…</Text>:error?<Text accessibilityRole="alert" style={styles.muted}>Review unavailable. Refresh before investigating.</Text>:current?<><Text style={styles.heading}>{current.pendingCount} unresolved{current.truncated?" · oldest 50 shown":""}</Text>
 {current.items.map(r=><View key={r.id} style={styles.item}><Text style={styles.heading}>{r.mutationType.replaceAll("_"," ")}</Text><Text style={styles.muted}>{new Date(r.receivedAt).toLocaleString("en-GH")}</Text><Text selectable style={styles.muted}>Review reference: {r.id}</Text></View>)}
 <Text style={styles.muted}>{current.pendingCount?"Provide review references to authorized support. No automatic replay.":"No unresolved server receipts in this branch."}</Text></>:null}</>:null}</Card>;
}
const styles=StyleSheet.create({card:{gap:spacing.s2},heading:{fontSize:typography.supporting,fontWeight:typography.weightBold,color:colors.textStrong},muted:{fontSize:typography.meta,lineHeight:typography.metaLine,color:colors.textMuted},item:{gap:spacing.s1,borderTopWidth:1,borderColor:colors.border,paddingVertical:spacing.s2}});
