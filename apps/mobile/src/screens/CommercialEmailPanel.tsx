import {useCallback,useEffect,useRef,useState} from "react";
import {StyleSheet,Text,View} from "react-native";
import {Directory,File,Paths} from "expo-file-system";
import * as Print from "expo-print";
import * as Crypto from "expo-crypto";
import {MobileApiError,type CommercialEmailDelivery,type CommercialEmailSession,type MobileApiClient,type MobileDocument} from "../api-client";
import {Button} from "../components/Button";
import {Banner} from "../components/Banner";
import {colors,spacing,typography} from "../theme";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function valid(value:unknown,id:string):value is CommercialEmailDelivery{
 if(!value||typeof value!=="object")return false;
 const d=value as CommercialEmailDelivery;
 return UUID.test(d.id)&&UUID.test(d.clientRequestId)&&d.documentId===id&&typeof d.recipientEmail==="string"&&/^[0-9a-f]{64}$/.test(d.pdfSha256)&&d.deliveryConfirmed===false&&["PREPARED","QUEUED","SENDING","ACCEPTED","REVIEW_REQUIRED","CANCELLED"].includes(d.status);
}
type Props={api:Pick<MobileApiClient,"openCommercialEmailSession">;userId:string;businessId:string;branchId:string;document:MobileDocument;disabled:boolean};
export function CommercialEmailPanel({api,userId,businessId,branchId,document,disabled}:Props){
 const session=useRef<CommercialEmailSession|null>(null),live=useRef(false),lock=useRef(false),generation=useRef(0);
 const requestKey=useRef<string|null>(null);
 const [rows,setRows]=useState<CommercialEmailDelivery[]>([]),[available,setAvailable]=useState(false),[ready,setReady]=useState(false),[verified,setVerified]=useState(false),[busy,setBusy]=useState(false);
 const [reviewed,setReviewed]=useState<string|null>(null),[recipientConfirmed,setRecipientConfirmed]=useState(false),[consent,setConsent]=useState(false),[cancel,setCancel]=useState<string|null>(null);
 const [error,setError]=useState(""),[notice,setNotice]=useState("");
 const shareable=document.status==="ISSUED"&&(!document.expiresAt||Date.parse(document.expiresAt)>Date.now());
 const resetReview=()=>{setReviewed(null);setRecipientConfirmed(false);setConsent(false);setCancel(null);};
 const refresh=useCallback(async()=>{
  const attempt=++generation.current;
  setVerified(false);
  const active=await api.openCommercialEmailSession(userId,businessId,branchId,document.id);
  try{
   const result=await active.list();
   if(!live.current||attempt!==generation.current)return;
   if(result.deliveryConfirmed!==false||!Array.isArray(result.deliveries)||!result.deliveries.every(d=>valid(d,document.id)))throw new Error("Unexpected delivery history.");
   session.current=active;setRows(result.deliveries);setReady(result.senderReady===true);setAvailable(true);setVerified(true);
  }catch(e){
   if(e instanceof MobileApiError&&e.statusCode===404){if(live.current&&attempt===generation.current){setAvailable(false);session.current=null;}return;}
   throw e;
  }
 },[api,userId,businessId,branchId,document.id]);
 useEffect(()=>{live.current=true;void refresh().catch(e=>{if(live.current)setError(e instanceof Error?e.message:"Could not verify email history.");});return()=>{live.current=false;session.current=null;++generation.current;};},[refresh]);
 async function run(action:()=>Promise<void>){
  if(lock.current||disabled||!live.current)return;
  lock.current=true;setBusy(true);setError("");setNotice("");
  try{await action();}catch(e){if(live.current){setVerified(false);session.current=null;resetReview();setError((e instanceof Error?e.message:"Email operation not confirmed.")+" Refresh history before taking another action.");}}
  finally{lock.current=false;if(live.current)setBusy(false);}
 }
 async function mutation(action:(s:CommercialEmailSession)=>Promise<{delivery:CommercialEmailDelivery}>,expected:CommercialEmailDelivery["status"],prior?:CommercialEmailDelivery){
  const active=session.current;if(!active||!verified)throw new Error("Refresh delivery history.");
  const result=await action(active);
  if(!live.current)return;
  const d=result.delivery;
  if(!valid(d,document.id)||d.status!==expected||(prior&&(d.id!==prior.id||d.pdfSha256!==prior.pdfSha256)))throw new Error("Server outcome requires review.");
  resetReview();await refresh();
  if(live.current)setNotice(expected==="PREPARED"?"Private PDF prepared. Review before authorizing.":expected==="QUEUED"?"Queued for verified email transport. Delivery is not confirmed.":"Unsent email cancelled.");
 }
 async function preview(d:CommercialEmailDelivery){
  const active=session.current;if(!active||!verified)throw new Error("Refresh delivery history.");
  const bytes=await active.preview(d.id);
  const hash=Array.from(new Uint8Array(await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256,Uint8Array.from(bytes)))).map(n=>n.toString(16).padStart(2,"0")).join("");
  if(hash!==d.pdfSha256)throw new Error("PDF checksum mismatch.");
  await active.assertCurrent();if(!live.current)return;
  const root=new Directory(Paths.cache,"tradeos-private-email-preview");root.create({intermediates:true,idempotent:true});
  const folder=new Directory(root,Crypto.randomUUID());folder.create();
  try{
   const file=new File(folder,"TradeOS-document.pdf");file.create();file.write(bytes);
   await active.assertCurrent();if(!live.current)return;
   // Opens the device's native print preview. Explicit review/consent remains separate.
   await Print.printAsync({uri:file.uri});
   await active.assertCurrent();if(live.current){setReviewed(d.id);setConsent(false);setRecipientConfirmed(false);}
  }finally{try{folder.delete();}catch{/* OS may remove cache first. */}}
 }
 const active=rows.find(d=>d.status!=="CANCELLED");
 const blocked=busy||disabled||!verified;
 if(!available&&!error)return null;
 return <View style={styles.panel}>
  <Text accessibilityRole="header" style={styles.heading}>Email document</Text>
  <Button accessibilityLabel="Refresh email history" variant="secondary" size="compact" disabled={busy||disabled} onPress={()=>void run(async()=>{resetReview();await refresh();})}>Refresh email history</Button>
  {error?<Banner tone="warning" message={error}/>:null}{notice?<Banner tone="info" message={notice}/>:null}
  {available?<><Text style={styles.muted}>{ready?"Verified sender configured. SMTP acceptance is not delivery confirmation.":"Verified sender unavailable. Sending is disabled."}</Text>
  {!active&&shareable&&document.customerEmail?<Button accessibilityLabel="Prepare email PDF" disabled={blocked} onPress={()=>void run(async()=>{const key=requestKey.current??Crypto.randomUUID();requestKey.current=key;await mutation(s=>s.prepare(key,document.customerEmail!),"PREPARED");requestKey.current=null;})}>Prepare email PDF</Button>:null}
  {!active&&shareable&&!document.customerEmail?<Text style={styles.muted}>No recorded customer email.</Text>:null}
  {rows.map(d=><View key={d.id} style={styles.delivery}><Text style={styles.heading}>{d.recipientEmail}</Text><Text style={styles.muted}>{d.status.replaceAll("_"," ")}</Text>
   {d.status==="ACCEPTED"?<Text style={styles.muted}>Accepted by the email server; customer delivery is not confirmed.</Text>:null}
   {d.status==="REVIEW_REQUIRED"?<Banner tone="warning" message="Outcome uncertain. Verify with the customer. Resending is blocked."/>:null}
   {d.status==="PREPARED"&&shareable?<><Button accessibilityLabel="Open exact PDF for review" variant="secondary" disabled={blocked} onPress={()=>void run(()=>preview(d))}>Open exact PDF for review / print</Button>
    {reviewed===d.id?<><Button accessibilityLabel="Confirm reviewed PDF and recipient" variant={recipientConfirmed?"gold":"secondary"} disabled={blocked} onPress={()=>setRecipientConfirmed(v=>!v)}>{recipientConfirmed?"Confirmed recipient and PDF":"Confirm reviewed PDF and recipient"}</Button>
    <Button accessibilityLabel="Confirm customer expects email" variant={consent?"gold":"secondary"} disabled={blocked} onPress={()=>setConsent(v=>!v)}>{consent?"Customer consent confirmed":"Confirm customer expects email"}</Button>
    <Button accessibilityLabel="Authorize email" disabled={blocked||!ready||!recipientConfirmed||!consent} onPress={()=>void run(()=>mutation(s=>s.authorize(d.id,d.recipientEmail,d.pdfSha256),"QUEUED",d))}>Authorize email</Button></>:null}</>:null}
   {["PREPARED","QUEUED"].includes(d.status)?cancel===d.id?<><Text style={styles.muted}>Cancel this unsent email?</Text><Button accessibilityLabel="Confirm cancellation" variant="danger" disabled={blocked} onPress={()=>void run(()=>mutation(s=>s.cancel(d.id),"CANCELLED",d))}>Confirm cancellation</Button><Button accessibilityLabel="Keep email" variant="secondary" disabled={busy||disabled} onPress={()=>setCancel(null)}>Keep email</Button></>:<Button accessibilityLabel="Cancel unsent email" variant="secondary" disabled={blocked} onPress={()=>setCancel(d.id)}>Cancel unsent email</Button>:null}
  </View>)}</>:null}
 </View>;
}
const styles=StyleSheet.create({panel:{gap:spacing.s2,borderTopWidth:1,borderColor:colors.border,paddingTop:spacing.s3},delivery:{gap:spacing.s2,paddingVertical:spacing.s2,borderBottomWidth:1,borderColor:colors.border},heading:{fontSize:typography.supporting,fontWeight:typography.weightBold,color:colors.textStrong},muted:{fontSize:typography.meta,lineHeight:typography.metaLine,color:colors.textMuted}});
