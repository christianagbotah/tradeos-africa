import {useEffect,useRef,useState} from "react";
import {ScrollView,Text,View,StyleSheet} from "react-native";
import {deliveryEstimateMinor,isDeliveryQuote,type DeliveryQuote,type DeliveryQuoteDecision} from "@tradeos/contracts";
import type {MobileApiClient} from "../api-client";
import {Button} from "../components/Button";
import {Card} from "../components/Card";
import {Input} from "../components/Input";
import {Banner} from "../components/Banner";
import {colors,spacing,typography} from "../theme";
type Props={api:MobileApiClient;userId:string;businessId:string;branchId:string;role:string;online:boolean;onBack:()=>void};
const money=(n:number,c:string)=>(c==="GHS"?"₵":c+" ")+(n/100).toLocaleString("en-GH",{minimumFractionDigits:2,maximumFractionDigits:2});
export function MerchantDeliveryQuoteScreen(props:Props){
 const {online,role}=props;
 return <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled"><Button variant="ghost" accessibilityLabel="Back to more" onPress={props.onBack}>← Back</Button><Text style={styles.title}>Delivery quotations</Text>
 {role!=="OWNER"?<Banner tone="warning" message="Business owner access required."/>:!online?<Banner tone="warning" message="Connect to review current quotations."/>:<Inbox key={[props.userId,props.businessId,props.branchId].join(":")} {...props}/>}</ScrollView>;
}
function Inbox({api,userId,businessId,branchId}:Props){
 const [quotes,setQuotes]=useState<DeliveryQuote[]>([]),[selected,setSelected]=useState<{q:DeliveryQuote;decision:"QUOTED"|"DECLINED"}|null>(null),[fee,setFee]=useState("");
 const [busy,setBusy]=useState(false),[verified,setVerified]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const live=useRef(false),lock=useRef(false);
 async function run(fn:()=>Promise<void>){if(lock.current||!live.current)return;lock.current=true;setBusy(true);setError("");setNotice("");try{await fn();}catch(e){if(live.current){setVerified(false);setError((e instanceof Error?e.message:"Decision not verified.")+" Refresh inbox before continuing.");}}finally{lock.current=false;if(live.current)setBusy(false);}}
 async function refresh(){setVerified(false);setSelected(null);const data=await api.listMerchantDeliveryQuotes(userId,businessId,branchId);if(!live.current)return;if(!data.quotes.every(isDeliveryQuote))throw Error("Inbox acknowledgement invalid");setQuotes(data.quotes);setVerified(true);}
 useEffect(()=>{live.current=true;void run(refresh);return()=>{live.current=false;};},[]);
 const minor=deliveryEstimateMinor(fee),valid=selected?.decision==="DECLINED"||minor!==null&&Number.isSafeInteger((selected?.q.listedSubtotalMinor??0)+minor);
 function choose(q:DeliveryQuote,decision:"QUOTED"|"DECLINED"){setSelected({q,decision});setFee("");setNotice("");}
 function confirm(){if(!selected||!verified||!valid)return;const {q,decision}=selected,payload:DeliveryQuoteDecision=decision==="QUOTED"?{expectedRevision:q.revision,decision,deliveryMinor:minor!}:{expectedRevision:q.revision,decision};
 void run(async()=>{const data=await api.decideMerchantDeliveryQuote(userId,businessId,branchId,q.id,payload);if(!live.current)return;if(!isDeliveryQuote(data.quote)||data.quote.id!==q.id||data.quote.revision!==q.revision+1||data.quote.state!==decision||data.quote.deliveryMinor!==(decision==="QUOTED"?minor:null))throw Error("Decision acknowledgement not verified.");setQuotes(old=>old.map(x=>x.id===q.id?data.quote:x));setSelected(null);setFee("");setNotice(decision==="QUOTED"?"Estimate sent. No order or payment placed.":"Quotation declined.");});}
 return <><Banner tone="info" message="Manual delivery estimates for this branch. No stock hold, payment or confirmed delivery."/><Button variant="secondary" disabled={busy} accessibilityLabel="Refresh delivery quotation inbox" onPress={()=>void run(refresh)}>Refresh inbox</Button>
 {quotes.map(q=><Card padding="comfortable" key={q.id}><Text style={styles.heading}>{q.destinationLocality}</Text><Text style={styles.meta}>{verified?q.state:"Unverified status"} · {q.id.slice(0,8)}</Text><Text style={styles.meta}>Expires {new Date(q.expiresAt).toLocaleString()}</Text>{q.lines.map(l=><Text key={l.unitId} style={styles.name}>{l.name} × {l.quantity}</Text>)}<Text style={styles.name}>Listed subtotal: {money(q.listedSubtotalMinor,q.currencyCode)}</Text>{q.deliveryMinor!==null&&q.estimatedSubtotalWithDeliveryMinor!==null?<><Text style={styles.meta}>Delivery estimate: {money(q.deliveryMinor,q.currencyCode)}</Text><Text style={styles.name}>Estimated subtotal with delivery: {money(q.estimatedSubtotalWithDeliveryMinor,q.currencyCode)}</Text></>:null}
 {q.state==="REQUESTED"?<View style={styles.row}><Button size="compact" disabled={busy||!verified} accessibilityLabel={"Prepare estimate "+q.id.slice(0,8)} onPress={()=>choose(q,"QUOTED")}>Prepare estimate</Button><Button size="compact" variant="secondary" disabled={busy||!verified} accessibilityLabel={"Decline quotation "+q.id.slice(0,8)} onPress={()=>choose(q,"DECLINED")}>Decline</Button></View>:null}</Card>)}
 {verified&&!quotes.length?<Text style={styles.meta}>No delivery quotations.</Text>:null}
 {selected?<Card padding="comfortable"><Text style={styles.heading}>{selected.decision==="QUOTED"?"Review delivery estimate":"Decline quotation?"}</Text><Text style={styles.meta}>{selected.q.destinationLocality}</Text>{selected.decision==="QUOTED"?<><Input label="Estimated delivery fee" keyboardType="decimal-pad" value={fee} onChangeText={setFee} editable={!busy} placeholder="0.00"/>{valid&&minor!==null?<Text style={styles.name}>Estimated subtotal with delivery: {money(selected.q.listedSubtotalMinor+minor,selected.q.currencyCode)}</Text>:null}</>:null}<Button disabled={busy||!verified||!valid} accessibilityLabel={selected.decision==="QUOTED"?"Send estimate":"Confirm decline"} onPress={confirm}>{selected.decision==="QUOTED"?"Send estimate":"Confirm decline"}</Button><Button variant="secondary" disabled={busy} accessibilityLabel="Cancel quote edit" onPress={()=>setSelected(null)}>Cancel edit</Button></Card>:null}
 {busy?<Text style={styles.meta}>Verifying…</Text>:null}{error?<Banner tone="danger" message={error}/>:null}{notice?<Banner tone="info" message={notice}/>:null}</>;
}
const styles=StyleSheet.create({content:{padding:spacing.s4,gap:spacing.s3,paddingBottom:spacing.s8},title:{fontSize:typography.page,fontWeight:typography.weightHeavy,color:colors.textStrong},heading:{fontSize:typography.section,fontWeight:typography.weightBold,color:colors.textStrong},name:{fontSize:typography.supporting,fontWeight:typography.weightBold,color:colors.textStrong},meta:{fontSize:typography.meta,color:colors.textMuted},row:{flexDirection:"row",flexWrap:"wrap",gap:spacing.s2}});
