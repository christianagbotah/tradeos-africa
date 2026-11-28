import {useEffect,useRef,useState} from "react";
import {ScrollView,StyleSheet,Text,View} from "react-native";
import type {DeliveryRider,DeliveryAvailability} from "@tradeos/contracts";
import type {MobileApiClient} from "../api-client";
import {Button} from "../components/Button";
import {Banner} from "../components/Banner";
import {Card} from "../components/Card";
import {colors,spacing,typography} from "../theme";
const label=(a:DeliveryAvailability)=>a==="AVAILABLE"?"Available":a==="UNAVAILABLE"?"Unavailable":"Off duty";
export function DeliveryRosterScreen({api,userId,businessId,branchId,role,online,onBack}:{api:MobileApiClient;userId:string;businessId:string;branchId:string;role:string;online:boolean;onBack:()=>void}){
 const owner=role==="OWNER",allowed=owner||role==="STAFF";
 const [riders,setRiders]=useState<DeliveryRider[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const live=useRef(false),lock=useRef(false),connected=useRef(online);connected.current=online;
 async function run(fn:()=>Promise<void>){if(!allowed||!connected.current||lock.current)return;lock.current=true;setBusy(true);setError("");setNotice("");try{await fn();}catch(e){if(live.current)setError(e instanceof Error?e.message:"Delivery operation failed. Refresh to verify.");}finally{lock.current=false;if(live.current)setBusy(false);}}
 async function refresh(){const result=owner?(await api.deliveryRoster(userId,businessId,branchId)).riders:[(await api.myDeliveryProfile(userId,businessId,branchId)).rider];if(live.current&&connected.current)setRiders(result);}
 useEffect(()=>{live.current=true;return()=>{live.current=false;};},[]);
 useEffect(()=>{setRiders([]);if(online&&allowed)void run(refresh);},[online]);
 function change(r:DeliveryRider,a:DeliveryAvailability){void run(async()=>{const response=await api.setDeliveryAvailability(userId,businessId,branchId,r.revision,a);if(!live.current||!connected.current)return;setRiders([response.rider]);setNotice("Duty status saved.");});}
 return <ScrollView contentContainerStyle={styles.content}>
 <Button variant="secondary" accessibilityLabel="Back to more" onPress={onBack}>Back</Button>
 <Text style={styles.heading}>{owner?"Delivery personnel":"My delivery availability"}</Text>
 <Banner tone="info" message={owner?"Manage roster profiles on the web portal. This screen shows branch-scoped duty status.":"Renew your availability deliberately. It expires after 30 minutes. Dispatch and tracking are not yet enabled."}/>
 {!allowed?<Banner tone="warning" message="Delivery roster access is unavailable."/>:!online?<Banner tone="warning" message="Connect to verify current duty status."/>:<>
 <Button variant="secondary" disabled={busy} accessibilityLabel="Refresh delivery roster" onPress={()=>void run(refresh)}>Refresh status</Button>
 {riders.length?riders.map(r=><Card key={r.id} padding="comfortable"><Text style={styles.name}>{r.displayName}</Text><Text style={styles.meta}>{r.vehicleType.toLowerCase().replaceAll("_"," ")} · {r.serviceArea}</Text><Text style={styles.name}>{!r.eligible?"Staff access inactive":!r.enabled?"Disabled":label(r.availability)}</Text>{r.availabilityExpiresAt?<Text style={styles.meta}>Available until {new Date(r.availabilityExpiresAt).toLocaleTimeString()}</Text>:null}
 {!owner&&r.enabled&&r.eligible?<View style={styles.actions}>{(["AVAILABLE","UNAVAILABLE","OFF_DUTY"] as const).map(a=><Button key={a} variant={a==="AVAILABLE"?"primary":"secondary"} disabled={busy} accessibilityLabel={"Set "+label(a)} onPress={()=>change(r,a)}>{label(a)}</Button>)}</View>:null}</Card>):!busy&&!error?<Text style={styles.meta}>{owner?"No enrolled delivery staff. Add an active staff account in the web portal.":"No active rider profile."}</Text>:null}
 </>}
 {busy?<Text style={styles.meta}>Verifying…</Text>:null}{error?<Banner tone="danger" message={error}/>:null}{notice?<Banner tone="info" message={notice}/>:null}
 </ScrollView>;
}
const styles=StyleSheet.create({content:{padding:spacing.s4,gap:spacing.s3},heading:{fontSize:typography.section,fontWeight:typography.weightBold,color:colors.textStrong},name:{fontSize:typography.supporting,fontWeight:typography.weightBold,color:colors.textStrong},meta:{fontSize:typography.meta,color:colors.textMuted},actions:{gap:spacing.s2}});
