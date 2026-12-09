import {useEffect,useRef,useState} from "react";
import {StyleSheet,Text,View} from "react-native";
import {Card} from "../components/Card";
import {Button} from "../components/Button";
import type {MobileRuntime} from "../runtime";
import {workspaceLabel} from "../workspace-review";
import {colors,spacing,typography} from "../theme";
type Evidence=Awaited<ReturnType<MobileRuntime["getHeldReceiptEvidence"]>>;
export function HeldReceiptEvidenceCard({online,disabled,load}:{online:boolean;disabled:boolean;load:()=>Promise<Evidence>}){
 const [busy,setBusy]=useState(false),[data,setData]=useState<Evidence|null>(null),[error,setError]=useState(false);
 const generation=useRef(0),lock=useRef(false);
 useEffect(()=>{++generation.current;lock.current=false;setData(null);setError(false);setBusy(false);return()=>{++generation.current;};},[online]);
 async function refresh(){
  if(disabled||lock.current)return;
  lock.current=true;const n=++generation.current;setBusy(true);setData(null);setError(false);
  try{const result=await load();if(n===generation.current)setData(result);}
  catch{if(n===generation.current)setError(true);}
  finally{if(n===generation.current){lock.current=false;setBusy(false);}}
 }
 return <Card style={styles.card}><Text accessibilityRole="header" style={styles.heading}>Transaction review</Text>
 <Text style={styles.muted}>Review rejected and held transactions from this device and branch. Check their original references and compare with Sales. Read-only; no replay or deletion.</Text>
 <Button variant="secondary" disabled={disabled||busy} loading={busy} accessibilityLabel="Check held receipt evidence" onPress={()=>void refresh()}>Check original references</Button>
 {error?<Text accessibilityRole="alert" style={styles.muted}>Could not verify evidence. Preserve local records and contact TradeOS support.</Text>:null}
 {data?<><Text style={styles.muted}>{data.total} to review · {data.items.length} server references checked{data.unqueryable?" · "+data.unqueryable+" need manual reference review":""}</Text>
 {data.serverStatus==="OFFLINE"?<Text style={styles.muted}>Offline: local rejection details only. Connect to check server receipts.</Text>:data.serverStatus==="UNAVAILABLE"?<Text accessibilityRole="alert" style={styles.muted}>Server receipts could not be verified. Local rejection details are shown below. Retry when connected.</Text>:null}
 {data.rejections.map(x=><View key={"local:"+x.clientMutationId} style={styles.item}><Text style={styles.heading}>{workspaceLabel(x.mutationType)} · Rejected</Text><Text style={styles.muted}>Reason code: {x.errorCode?workspaceLabel(x.errorCode):"Not supplied"}</Text><Text selectable style={styles.muted}>Original reference: {x.clientMutationId}</Text><Text style={styles.muted}>{new Date(x.failedAt).toLocaleString("en-GH")}</Text></View>)}
 {data.items.map(x=><View key={x.clientMutationId} style={styles.item}><Text style={styles.heading}>Server: {workspaceLabel(x.receiptStatus)}</Text><Text selectable style={styles.muted}>{x.clientMutationId}</Text><Text style={styles.muted}>{x.receivedAt??"No matching receipt on this device"}</Text></View>)}
 <Text style={styles.muted}>A server receipt is not proof that the local payload matches. A missing receipt is not proof of non-posting. Do not enter replacement transactions.</Text></>:null}</Card>;
}
const styles=StyleSheet.create({card:{gap:spacing.s2},heading:{fontSize:typography.supporting,fontWeight:typography.weightBold,color:colors.textStrong},muted:{fontSize:typography.meta,lineHeight:typography.metaLine,color:colors.textMuted},item:{gap:spacing.s1,borderTopWidth:1,borderColor:colors.border,paddingVertical:spacing.s2}});
