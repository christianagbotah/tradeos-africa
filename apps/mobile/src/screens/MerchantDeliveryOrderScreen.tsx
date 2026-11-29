import {useEffect,useRef,useState} from "react";
import {ScrollView,Text,View,StyleSheet} from "react-native";
import {isDeliveryOrder,type DeliveryOrderRequest} from "@tradeos/contracts";
import type {MobileApiClient} from "../api-client";
import {Button} from "../components/Button";
import {Card} from "../components/Card";
import {Banner} from "../components/Banner";
import {colors,spacing,typography} from "../theme";
type Props={api:MobileApiClient;userId:string;businessId:string;branchId:string;role:string;online:boolean;onBack:()=>void};
const money=(n:number,c:string)=>(c==="GHS"?"₵":c+" ")+(n/100).toLocaleString("en-GH",{minimumFractionDigits:2,maximumFractionDigits:2});
const labels={REQUESTED:"Awaiting review",CANCELLED:"Cancelled by customer",DECLINED:"Declined",EXPIRED:"Expired"} as const;
export function MerchantDeliveryOrderScreen(props:Props){
 return <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled"><Button variant="ghost" accessibilityLabel="Back to more" onPress={props.onBack}>← Back</Button><Text style={styles.title}>Delivery order requests</Text>
 {props.role!=="OWNER"?<Banner tone="warning" message="Business owner access required."/>:!props.online?<Banner tone="warning" message="Connect to review current requests."/>:<Inbox key={[props.userId,props.businessId,props.branchId].join(":")} {...props}/>}</ScrollView>;
}
function Inbox({api,userId,businessId,branchId}:Props){
 const [orders,setOrders]=useState<DeliveryOrderRequest[]>([]),[selected,setSelected]=useState<DeliveryOrderRequest|null>(null),[enabled,setEnabled]=useState(false),[verified,setVerified]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const live=useRef(false),lock=useRef(false);
 async function run(fn:()=>Promise<void>){if(!live.current||lock.current)return;lock.current=true;setBusy(true);setError("");setNotice("");try{await fn();}catch(e){if(live.current){setVerified(false);setError((e instanceof Error?e.message:"Request not verified.")+" Refresh before continuing.");}}finally{lock.current=false;if(live.current)setBusy(false);}}
 async function refresh(){
  setVerified(false);setSelected(null);const c=await api.deliveryOrderCapabilities();if(!live.current)return;
  const allowed=c.deliveryOrderRequestsEnabled===true&&c.finalTotalConfirmed===false&&c.paymentEnabled===false&&c.dispatchEnabled===false;setEnabled(allowed);if(!allowed){setOrders([]);return;}
  const data=await api.listMerchantDeliveryOrders(userId,businessId,branchId);if(!live.current)return;if(!Array.isArray(data.orders)||!data.orders.every(isDeliveryOrder))throw Error("Order inbox not verified.");setOrders(data.orders);setVerified(true);
 }
 useEffect(()=>{live.current=true;void run(refresh);return()=>{live.current=false;};},[]);
 function decline(){if(!enabled||!verified||!selected||selected.state!=="REQUESTED")return;const o=selected;void run(async()=>{const data=await api.declineMerchantDeliveryOrder(userId,businessId,branchId,o.id,o.revision);if(!live.current)return;if(!isDeliveryOrder(data.order)||data.order.id!==o.id||data.order.state!=="DECLINED"||data.order.revision!==o.revision+1||data.order.stockReserved)throw Error("Decline acknowledgement not verified.");setOrders(old=>old.map(x=>x.id===o.id?data.order:x));setSelected(null);setNotice("Request declined. Temporary stock hold released.");});}
 return <><Banner tone="info" message="Customers accepted estimates and requested temporary inventory holds. Final price, dispatch and payment are not confirmed."/><Button variant="secondary" disabled={busy} accessibilityLabel="Refresh delivery order inbox" onPress={()=>void run(refresh)}>Refresh inbox</Button>
 {!enabled&&!busy&&!error?<Text style={styles.meta}>Delivery order requests are unavailable in this workspace.</Text>:null}
 {enabled?orders.map(o=><Card key={o.id} padding="comfortable"><Text style={styles.heading}>{o.destinationLocality}</Text><Text style={styles.meta}>{verified?labels[o.state]:"Refresh to verify status"} · {o.id.slice(0,8)}</Text>{o.lines.map(l=><Text key={l.unitId} style={styles.name}>{l.name} × {l.quantity}</Text>)}<Text style={styles.meta}>Listed subtotal: {money(o.listedSubtotalMinor,o.currencyCode)}</Text><Text style={styles.meta}>Estimated delivery fee: {money(o.deliveryMinor,o.currencyCode)}</Text><Text style={styles.name}>Accepted estimate: {money(o.acceptedEstimateMinor,o.currencyCode)}</Text><Text style={styles.meta}>{o.stockReserved&&Date.parse(o.expiresAt)>Date.now()?"Stock held until "+new Date(o.expiresAt).toLocaleString()+". Refresh for current status.":"No active stock hold."}</Text>{o.state==="REQUESTED"?<Button variant="secondary" disabled={busy||!verified} accessibilityLabel={"Decline delivery request "+o.id.slice(0,8)} onPress={()=>{setSelected(o);setNotice("");}}>Decline request</Button>:null}</Card>):null}
 {verified&&!orders.length?<Text style={styles.meta}>No delivery order requests.</Text>:null}
 {selected?<Card padding="comfortable"><Text style={styles.heading}>Decline delivery request?</Text><Text style={styles.name}>{selected.destinationLocality} · {money(selected.acceptedEstimateMinor,selected.currencyCode)}</Text><Text style={styles.meta}>This releases its temporary stock hold. No payment or sale was posted.</Text><Button disabled={busy||!verified} accessibilityLabel="Confirm delivery decline" onPress={decline}>Confirm decline</Button><Button variant="secondary" disabled={busy} accessibilityLabel="Keep delivery request" onPress={()=>setSelected(null)}>Keep request</Button></Card>:null}
 {busy?<Text style={styles.meta}>Verifying…</Text>:null}{error?<Banner tone="danger" message={error}/>:null}{notice?<Banner tone="info" message={notice}/>:null}</>;
}
const styles=StyleSheet.create({content:{padding:spacing.s4,gap:spacing.s3,paddingBottom:spacing.s8},title:{fontSize:typography.page,fontWeight:typography.weightHeavy,color:colors.textStrong},heading:{fontSize:typography.section,fontWeight:typography.weightBold,color:colors.textStrong},name:{fontSize:typography.supporting,fontWeight:typography.weightBold,color:colors.textStrong},meta:{fontSize:typography.meta,color:colors.textMuted}});
