import {useEffect,useRef,useState} from "react";
import {ScrollView,StyleSheet,Switch,Text,View} from "react-native";
import {DELIVERY_VEHICLE_TYPES,type DeliveryRider,type DeliveryAvailability,type StaffDirectoryItem} from "@tradeos/contracts";
import type {MobileApiClient} from "../api-client";
import {Button} from "../components/Button";
import {Banner} from "../components/Banner";
import {Card} from "../components/Card";
import {Input} from "../components/Input";
import {colors,spacing,typography} from "../theme";
import {canSaveRider,effectiveDuty,eligibleDeliveryStaff,riderDraft,type RiderDraft} from "../delivery-roster-model";
const label=(a:DeliveryAvailability)=>a==="AVAILABLE"?"Available":a==="UNAVAILABLE"?"Unavailable":"Off duty";
const vehicle=(v:string)=>v.toLowerCase().replaceAll("_"," ");
export function DeliveryRosterScreen({api,userId,businessId,branchId,role,online,onBack}:{api:MobileApiClient;userId:string;businessId:string;branchId:string;role:string;online:boolean;onBack:()=>void}){
 const owner=role==="OWNER",allowed=owner||role==="STAFF";
 const [riders,setRiders]=useState<DeliveryRider[]>([]),[staff,setStaff]=useState<StaffDirectoryItem[]>([]),[draft,setDraft]=useState<RiderDraft|null>(null),[search,setSearch]=useState("");
 const [busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState(""),[needsRefresh,setNeedsRefresh]=useState(true),[now,setNow]=useState(()=>Date.now());
 const live=useRef(false),epoch=useRef(0),lock=useRef(false),connected=useRef(online);connected.current=online;
 async function run(fn:(valid:()=>boolean)=>Promise<void>){
  if(!allowed||!connected.current||lock.current)return;
  const current=epoch.current,valid=()=>live.current&&connected.current&&epoch.current===current;
  lock.current=true;setBusy(true);setError("");setNotice("");
  try{await fn(valid);}catch(e){if(valid()){setNeedsRefresh(true);setError((e instanceof Error?e.message:"Delivery operation failed")+". Refresh status before retrying.");}}
  finally{if(valid()){lock.current=false;setBusy(false);}}
 }
 async function refresh(valid:()=>boolean){
  const [result,staffResult]:[{riders:DeliveryRider[]},{staff:StaffDirectoryItem[]}]=owner?await Promise.all([api.deliveryRoster(userId,businessId,branchId),api.deliveryStaff(userId,businessId)]):[{riders:[(await api.myDeliveryProfile(userId,businessId,branchId)).rider]},{staff:[]}];
  if(valid()){setRiders(result.riders);setStaff(staffResult.staff);setDraft(null);setSearch("");setNeedsRefresh(false);setNow(Date.now());}
 }
 useEffect(()=>{live.current=true;return()=>{live.current=false;epoch.current++;};},[]);
 useEffect(()=>{epoch.current++;lock.current=false;setBusy(false);setRiders([]);setStaff([]);setDraft(null);setSearch("");setError("");setNotice("");setNeedsRefresh(true);if(online&&allowed)void run(refresh);},[online]);
 useEffect(()=>{const tick=setInterval(()=>setNow(Date.now()),1000);return()=>clearInterval(tick);},[]);
 const eligible=eligibleDeliveryStaff(staff,riders);
 function change(r:DeliveryRider,a:DeliveryAvailability){if(needsRefresh)return;void run(async valid=>{const response=await api.setDeliveryAvailability(userId,businessId,branchId,r.revision,a);if(!valid())return;if(response.dispatchEnabled!==false||response.rider.id!==r.id||response.rider.revision!==r.revision+1)throw Error("Duty acknowledgement could not be verified");setRiders([response.rider]);setNow(Date.now());setNotice("Duty status saved.");});}
 function save(){
  if(!owner||needsRefresh||!draft||!canSaveRider(draft,eligible,riders))return;
  const {staffId,...input}=draft;
  void run(async valid=>{
   const result=await api.saveDeliveryRider(userId,businessId,branchId,staffId,{...input,serviceArea:input.serviceArea.trim()});
   if(!valid())return;
   if(result.dispatchEnabled!==false||result.rider.staffId!==staffId||result.rider.revision!==input.expectedRevision+1)throw Error("Save acknowledgement could not be verified");
   setRiders(old=>[...old.filter(r=>r.id!==result.rider.id),result.rider]);setDraft(null);setSearch("");setNotice("Rider profile saved.");
  });
 }
 function patch(p:Partial<RiderDraft>){setDraft(old=>old?{...old,...p}:null);}
 return <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
 <Button variant="secondary" accessibilityLabel="Back to more" onPress={onBack}>Back</Button>
 <Text style={styles.heading}>{owner?"Delivery personnel":"My delivery availability"}</Text>
 <Banner tone="info" message={owner?"Manage branch-scoped delivery profiles and duty status. Dispatch and tracking are not yet enabled.":"Renew your availability deliberately. It expires after 30 minutes. Dispatch and tracking are not yet enabled."}/>
 {!allowed?<Banner tone="warning" message="Delivery roster access is unavailable."/>:!online?<Banner tone="warning" message="Connect to verify current duty status."/>:<>
 <View style={styles.row}><Button variant="secondary" style={styles.flex} disabled={busy} accessibilityLabel="Refresh delivery roster" onPress={()=>void run(refresh)}>Refresh status</Button>
 {owner?<Button style={styles.flex} disabled={busy||needsRefresh} accessibilityLabel="Add delivery staff" onPress={()=>{setDraft(riderDraft());setSearch("");setNotice("");}}>Add rider</Button>:null}</View>
 {riders.length?riders.map(r=><Card key={r.id} padding="comfortable"><Text style={styles.name}>{r.displayName}</Text><Text style={styles.meta}>{vehicle(r.vehicleType)} · {r.serviceArea}</Text><Text style={styles.name}>{needsRefresh?"Status unverified":!r.eligible?"Staff access inactive":!r.enabled?"Disabled":label(effectiveDuty(r,now))}</Text>{!needsRefresh&&effectiveDuty(r,now)==="AVAILABLE"&&r.availabilityExpiresAt?<Text style={styles.meta}>Available until {new Date(r.availabilityExpiresAt).toLocaleTimeString()}</Text>:null}
 {owner?<Button variant="secondary" disabled={busy||needsRefresh} accessibilityLabel={"Edit "+r.displayName} onPress={()=>{setDraft(riderDraft(r));setNotice("");}}>Edit profile</Button>:r.enabled&&r.eligible?<View style={styles.actions}>{(["AVAILABLE","UNAVAILABLE","OFF_DUTY"] as const).map(a=><Button key={a} variant={a==="AVAILABLE"?"primary":"secondary"} disabled={busy||needsRefresh} accessibilityLabel={"Set "+label(a)} onPress={()=>change(r,a)}>{label(a)}</Button>)}</View>:null}</Card>):!busy&&!error?<Text style={styles.meta}>{owner?"No enrolled delivery staff. Invite an active staff account through Team & access first.":"No active rider profile."}</Text>:null}
 {owner&&draft?<Card padding="comfortable">
 <Text style={styles.name}>{draft.expectedRevision?"Edit rider":"Add delivery staff"}</Text>
 {draft.expectedRevision?<Text style={styles.meta}>{riders.find(r=>r.staffId===draft.staffId)?.displayName}</Text>:<>
 <Input label="Find staff" accessibilityLabel="Find staff" value={search} onChangeText={setSearch} editable={!busy} placeholder="Search active staff"/>
 {eligible.filter(s=>s.displayName.toLowerCase().includes(search.trim().toLowerCase())).map(s=><Button key={s.id} variant={draft.staffId===s.id?"primary":"secondary"} size="compact" disabled={busy} accessibilityLabel={"Select "+s.displayName} accessibilityState={{selected:draft.staffId===s.id,disabled:busy}} onPress={()=>patch({staffId:s.id})}>{s.displayName}</Button>)}
 {!eligible.length?<Text style={styles.meta}>No eligible staff. Invite an active staff account through Team & access first.</Text>:null}</>}
 <Text style={styles.name}>Vehicle</Text><View style={styles.options}>{DELIVERY_VEHICLE_TYPES.map(v=><Button key={v} size="compact" variant={draft.vehicleType===v?"primary":"secondary"} disabled={busy} accessibilityLabel={"Vehicle "+vehicle(v)} accessibilityState={{selected:draft.vehicleType===v,disabled:busy}} onPress={()=>patch({vehicleType:v})}>{vehicle(v)}</Button>)}</View>
 <Input label="Service area" accessibilityLabel="Service area" value={draft.serviceArea} maxLength={100} editable={!busy} onChangeText={serviceArea=>patch({serviceArea})} placeholder="Community or district"/>
 {draft.expectedRevision?<View style={styles.row}><Text style={[styles.name,styles.flex]}>Enabled</Text><Switch accessibilityLabel="Rider enabled" value={draft.enabled} disabled={busy} onValueChange={enabled=>patch({enabled})}/></View>:null}
 <Text style={styles.meta}>Saving resets duty status to off duty. The rider must renew availability.</Text>
 <View style={styles.row}><Button style={styles.flex} variant="secondary" disabled={busy} accessibilityLabel="Cancel rider edit" onPress={()=>setDraft(null)}>Cancel</Button><Button style={styles.flex} disabled={busy||needsRefresh||!canSaveRider(draft,eligible,riders)} accessibilityLabel="Save rider profile" onPress={save}>Save rider</Button></View>
 </Card>:null}
 </>}
 {busy?<Text style={styles.meta}>Verifying…</Text>:null}{error?<Banner tone="danger" message={error}/>:null}{notice?<Banner tone="info" message={notice}/>:null}
 </ScrollView>;
}
const styles=StyleSheet.create({content:{padding:spacing.s4,gap:spacing.s3},heading:{fontSize:typography.section,fontWeight:typography.weightBold,color:colors.textStrong},name:{fontSize:typography.supporting,fontWeight:typography.weightBold,color:colors.textStrong},meta:{fontSize:typography.meta,color:colors.textMuted},actions:{gap:spacing.s2},row:{flexDirection:"row",gap:spacing.s2,alignItems:"center"},flex:{flex:1},options:{flexDirection:"row",flexWrap:"wrap",gap:spacing.s2}});
