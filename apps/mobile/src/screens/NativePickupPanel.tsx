import {useEffect,useRef,useState} from "react";
import {Text,View,StyleSheet,Alert} from "react-native";
import * as Crypto from "expo-crypto";
import AsyncStorage from "@react-native-async-storage/async-storage";
import type {MarketplaceDetailResponse,PickupRequest,PickupRecoveryRecord} from "@tradeos/contracts";
import {MobileApiError,type MobileApiClient} from "../api-client";
import {pickupQuantityLimit,pickupAvailabilityLabel,reconcilePickupQuantities,pickupRecoveryKey,decodePickupRecovery,pickupRetryFresh,pickupMatchesRecovery} from "@tradeos/contracts";
import {Button} from "../components/Button";
import {Card} from "../components/Card";
import {Banner} from "../components/Banner";
import {colors,spacing,typography} from "../theme";
type Line={unitId:string;name:string;unitLabel:string;priceMinor:number;quantity:number;maxQuantity:number};
type Cart={store:MarketplaceDetailResponse["storefront"];lines:Line[]};
const money=(n:number,c:string)=>(c==="GHS"?"₵":c+" ")+(n/100).toLocaleString("en-GH",{minimumFractionDigits:2,maximumFractionDigits:2});
const states={REQUESTED:"Awaiting merchant",ACKNOWLEDGED:"Acknowledged",DECLINED:"Declined",CANCELLED:"Cancelled",EXPIRED:"Expired",COMPLETED:"Collected"} as const;
export function NativePickupPanel({api,userId,online,detail,onBack,onRefreshStock}:{api:MobileApiClient;userId:string|null;online:boolean;detail:MarketplaceDetailResponse|null;onBack:()=>void;onRefreshStock:(storeId:string)=>void}){
 const [enabled,setEnabled]=useState(false),[cart,setCart]=useState<Cart|null>(null),[orders,setOrders]=useState<PickupRequest[]>([]);
 const [pending,setPending]=useState<PickupRecoveryRecord|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const [limits,setLimits]=useState<Record<string,number>>({});
 const [reviewRequired,setReviewRequired]=useState(false);
 const [journalReady,setJournalReady]=useState(false);
 useEffect(()=>{setReviewRequired(false);setLimits({});if(!detail||pending||!cart||cart.store.id!==detail.storefront.id)return;
  const changes=cart.lines.map(l=>({unitId:l.unitId,availableQuantity:pickupQuantityLimit(detail.units.find(u=>u.id===l.unitId)?.availableQuantity),reason:"INSUFFICIENT_STOCK" as const}));
  if(changes.some(c=>(cart.lines.find(l=>l.unitId===c.unitId)?.quantity??0)>c.availableQuantity))setError("Stock changed. Quantities have been adjusted. Review your cart before submitting.");
  setCart(c=>c?{...c,lines:reconcilePickupQuantities(c.lines,changes)}:c);
 },[detail]);
 const limit=(u:MarketplaceDetailResponse["units"][number])=>limits[u.id]??pickupQuantityLimit(u.availableQuantity);
 const mounted=useRef(true),lock=useRef(false),connected=useRef(online);connected.current=online;
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 useEffect(()=>{let cancelled=false;setJournalReady(false);setPending(null);if(userId)void (async()=>{
  try{const stored=decodePickupRecovery(await AsyncStorage.getItem(pickupRecoveryKey(userId)));if(cancelled)return;setPending(stored);if(stored){setCart(null);setNotice("An interrupted pickup request was recovered locally. Check its original outcome.");}setJournalReady(true);}
  catch{if(!cancelled)setError("Pickup recovery storage could not be read. New orders are disabled until storage is available.");}
 })();return()=>{cancelled=true;};},[userId]);
 useEffect(()=>{let cancelled=false;setEnabled(false);if(online)void api.pickupCapabilities().then(x=>{if(!cancelled)setEnabled(x.pickupRequestsEnabled);}).catch(()=>{});return()=>{cancelled=true;};},[api,online]);
 async function run(fn:()=>Promise<void>){if(lock.current||!connected.current)return;lock.current=true;setBusy(true);setError("");setNotice("");try{await fn();}catch(e){if(mounted.current)setError(e instanceof Error?e.message:"Request failed");}finally{lock.current=false;if(mounted.current)setBusy(false);}}
 async function saveRecovery(uid:string,record:PickupRecoveryRecord){
  const key=pickupRecoveryKey(uid),existing=decodePickupRecovery(await AsyncStorage.getItem(key));
  if(existing&&existing.input.clientRequestId!==record.input.clientRequestId)throw Error("Another pending request exists. Reopen pickup requests and check its outcome first.");
  const safe=decodePickupRecovery(JSON.stringify(record));if(!safe)throw Error("Could not validate pickup recovery");
  await AsyncStorage.setItem(key,JSON.stringify(safe));
 }
 async function clearRecovery(uid:string,record:PickupRecoveryRecord){
  const key=pickupRecoveryKey(uid),existing=decodePickupRecovery(await AsyncStorage.getItem(key));
  if(existing?.input.clientRequestId===record.input.clientRequestId)await AsyncStorage.removeItem(key);
 }
 function checkRecovery(){
  if(!userId||!pending)return;const record=pending;
  void run(async()=>{const result=await api.recoverPickupRequest(userId,record.input.clientRequestId);if(!mounted.current)return;
   if(result.request===null){setNotice("No matching request is visible yet. This is not proof that an interrupted submission failed. Check again or retry the same fresh request.");return;}
   if(!pickupMatchesRecovery(result.request,record))throw Error("Original request response could not be verified. Keep the recovery reference.");
   await clearRecovery(userId,record);if(!mounted.current)return;setPending(null);setCart(null);setOrders(old=>[result.request!,...old.filter(r=>r.id!==result.request!.id)]);setNotice("Original request recovered: "+states[result.request.state]+". No new order was placed.");onRefreshStock(record.input.storefrontId);
  });
 }
 function discardRecovery(){
  if(!userId||!pending)return;const record=pending;
  Alert.alert("Discard local reference?","This does not cancel a submitted request. Check your request history first.",[{text:"Keep",style:"cancel"},{text:"Discard",onPress:()=>void run(async()=>{await clearRecovery(userId,record);if(mounted.current){setPending(null);setCart(null);setNotice("Local reference discarded. Check history before starting a new request.");}})}]);
 }
 async function refresh(){if(!userId)return;const data=await api.listPickupRequests(userId);if(mounted.current&&connected.current)setOrders(data.requests);}
 function add(u:MarketplaceDetailResponse["units"][number]){
  if(!detail||busy||pending||reviewRequired||!journalReady||u.kind==="SERVICE"||!detail.storefront.pickup)return;
  if(cart?.lines.length&&cart.store.id!==detail.storefront.id){setError("Finish or clear your other shop cart first.");return;}
  const max=limit(u),current=cart?.lines.find(l=>l.unitId===u.id)?.quantity??0;
  if(current>=max){setError(max===0?u.name+" is unavailable.":(max===99?"Maximum 99 per request for ":"Only "+max+" available for ")+u.name+".");return;}
  setError("");setCart(old=>{
   const lines=old?.store.id===detail.storefront.id?old.lines:[],existing=lines.find(l=>l.unitId===u.id);
   if(existing)return {store:detail.storefront,lines:lines.map(l=>l.unitId===u.id?{...l,quantity:Math.min(max,l.quantity+1),maxQuantity:max}:l)};
   if(lines.length>=20)return old;
   return {store:detail.storefront,lines:[...lines,{unitId:u.id,name:u.name,unitLabel:u.unitLabel,priceMinor:u.priceMinor,quantity:1,maxQuantity:max}]};
  });
 }
 function adjust(id:string,delta:number){if(busy||pending)return;const line=cart?.lines.find(l=>l.unitId===id);if(!line)return;const q=line.quantity+delta;if(q>line.maxQuantity)setError((line.maxQuantity===99?"Maximum 99 per request for ":"Only "+line.maxQuantity+" available for ")+line.name+".");else setError("");setCart(c=>c?{...c,lines:c.lines.map(l=>l.unitId===id?{...l,quantity:Math.min(l.maxQuantity,q)}:l).filter(l=>l.quantity>0)}:c);}
 const total=cart?.lines.reduce((n,l)=>n+l.quantity*l.priceMinor,0)??0,quantity=cart?.lines.reduce((n,l)=>n+l.quantity,0)??0;
 function send(){if(!userId||!journalReady||lock.current||!online)return;
  if(!pending&&(!cart?.lines.length||!Number.isSafeInteger(total)||quantity>200))return;
  const input=pending?.input??{storefrontId:cart!.store.id,clientRequestId:Crypto.randomUUID(),currencyCode:cart!.store.currencyCode,lines:cart!.lines.map(l=>({unitId:l.unitId,quantity:l.quantity,expectedPriceMinor:l.priceMinor}))};
  const record:PickupRecoveryRecord=pending??{version:1,createdAt:Date.now(),input};
  if(!pickupRetryFresh(record)){setError("This older submission is lookup-only. Check the original request before starting again.");return;}
  void run(async()=>{await saveRecovery(userId,record);if(!mounted.current)return;setPending(record);let result;try{result=await api.submitPickupRequest(userId,input);}catch(e){if(e instanceof MobileApiError&&e.statusCode===409&&e.code==="MARKETPLACE_LISTING_CHANGED"&&mounted.current){await clearRecovery(userId,record);if(!mounted.current)return;setPending(null);setCart(null);setLimits({});setReviewRequired(true);onRefreshStock(input.storefrontId);throw Error("Shop prices or availability changed. No request was created. Review the refreshed menu and add your items again.");}if(e instanceof MobileApiError&&e.code==="MARKETPLACE_STOCK_CHANGED"&&e.stockChanges.length&&mounted.current){await clearRecovery(userId,record);if(!mounted.current)return;setPending(null);setLimits(old=>({...old,...Object.fromEntries(e.stockChanges.map(x=>[x.unitId,x.availableQuantity]))}));setCart(c=>c?{...c,lines:reconcilePickupQuantities(c.lines,e.stockChanges)}:c);onRefreshStock(input.storefrontId);throw Error(e.stockChanges.map(x=>(cart?.lines.find(l=>l.unitId===x.unitId)?.name??"Item")+": "+(x.availableQuantity?"only "+x.availableQuantity+" available; quantity adjusted":"unavailable; removed")).join(". ")+". Review your cart and submit again.");}throw e;}if(!mounted.current)return;if(!pickupMatchesRecovery(result.request,record))throw Error("Submission response could not be verified. Check the original request.");await clearRecovery(userId,record);if(!mounted.current)return;setOrders(old=>[result.request,...old.filter(r=>r.id!==result.request.id)]);setPending(null);setCart(null);setNotice(result.request.stockReserved?"Request recorded. Stock held temporarily. Final price and payment not confirmed.":"Original request: "+states[result.request.state]+". No duplicate order was placed.");onRefreshStock(input.storefrontId);});
 }
 if(!enabled||!online)return null;
 return <Card padding="comfortable"><Text style={styles.heading}>Pickup requests</Text><Banner tone="info" message="Stock checked and held temporarily on submission. Final price and payment not confirmed."/>
 {!userId?<><Text style={styles.meta}>Sign in using your TradeOS account. You do not need a business membership.</Text><Button variant="secondary" accessibilityLabel="Back to sign in" onPress={onBack}>Back to sign in</Button></>:<>
 {reviewRequired&&detail?<Button variant="secondary" disabled={busy} accessibilityLabel="Refresh current prices" onPress={()=>onRefreshStock(detail.storefront.id)}>Refresh current prices</Button>:null}
 {detail?.storefront.pickup?detail.units.filter(u=>u.kind!=="SERVICE").map(u=><View key={u.id} style={styles.line}><View style={styles.flex}><Text style={styles.name}>{u.name}</Text><Text style={styles.meta}>{u.unitLabel} · {pickupAvailabilityLabel(u.availableQuantity==null?null:limit(u))}</Text></View><Button size="compact" variant="secondary" disabled={busy||!!pending||reviewRequired||!journalReady||limit(u)===0} accessibilityLabel={"Add "+u.name} onPress={()=>add(u)}>Add</Button></View>):null}
 {cart?.lines.length?<><Text style={styles.heading}>{cart.store.name} · Cart</Text>{cart.lines.map(l=><View key={l.unitId} style={styles.cartLine}><Text style={styles.name}>{l.name} · {l.unitLabel}</Text><View style={styles.line}><Button size="compact" variant="secondary" disabled={busy||!!pending} accessibilityLabel={"Reduce "+l.name} onPress={()=>adjust(l.unitId,-1)}>−</Button><Text style={styles.name}>{l.quantity}</Text><Button size="compact" variant="secondary" disabled={busy||!!pending} accessibilityLabel={"Increase "+l.name} onPress={()=>adjust(l.unitId,1)}>+</Button><Text style={styles.name}>{money(l.quantity*l.priceMinor,cart.store.currencyCode)}</Text></View></View>)}
 <Text style={styles.name}>Listed subtotal: {money(total,cart.store.currencyCode)}</Text>
 <Button disabled={busy||!journalReady||!!pending&&!pickupRetryFresh(pending)||quantity>200||!Number.isSafeInteger(total)} accessibilityLabel={pending?"Retry same request":"Send pickup request"} onPress={send}>{pending?"Retry same request":"Send pickup request"}</Button>
 <Button variant="secondary" disabled={busy||!!pending||detail?.storefront.id!==cart.store.id} accessibilityLabel="Refresh stock" onPress={()=>onRefreshStock(cart.store.id)}>Refresh stock</Button>
 <Button variant="secondary" disabled={busy||!!pending} accessibilityLabel="Clear cart" onPress={()=>setCart(null)}>Clear cart</Button>
 </>:null}
 {pending?<><Banner tone="warning" message={"Interrupted request "+pending.input.clientRequestId.slice(0,8)+" · "+money(pending.input.lines.reduce((n,l)=>n+l.quantity*l.expectedPriceMinor,0),pending.input.currencyCode)+". No automatic retry occurs."}/><Button disabled={busy} accessibilityLabel="Check original request" onPress={checkRecovery}>Check original request</Button>{!cart?<Button variant="secondary" disabled={busy||!journalReady||!pickupRetryFresh(pending)} accessibilityLabel="Retry same request" onPress={send}>Retry same request</Button>:null}{!pickupRetryFresh(pending)?<Text style={styles.meta}>Older request: lookup only.</Text>:null}<Button variant="secondary" disabled={busy} accessibilityLabel="Discard local reference" onPress={discardRecovery}>Discard local reference</Button></>:null}
 <Button variant="secondary" disabled={busy} accessibilityLabel="Refresh requests" onPress={()=>void run(refresh)}>Refresh requests</Button>
 {orders.length?orders.map(r=><View key={r.id} style={styles.cartLine}><Text style={styles.name}>{r.storefrontName}</Text><Text style={styles.meta}>{states[r.state]} · {money(r.subtotalMinor,r.currencyCode)}</Text><Text style={styles.meta}>Request {r.id.slice(0,8)}</Text>
 {r.collection?<Text style={styles.meta}>Merchant recorded cash collection: {money(r.collection.amountMinor,r.currencyCode)}.</Text>:null}
 {r.stockReserved&&r.stockHoldExpiresAt?<Text style={styles.meta}>Stock held until {new Date(r.stockHoldExpiresAt).toLocaleString()}. Final price not confirmed.</Text>:r.stockHoldExpiresAt&&r.state!=="COMPLETED"?<Text style={styles.meta}>Stock hold ended.</Text>:null}
 {r.lines.map(l=><Text key={l.unitId} style={styles.meta}>{l.name} × {l.quantity}</Text>)}
 {["REQUESTED","ACKNOWLEDGED"].includes(r.state)?<Button variant="secondary" disabled={busy} accessibilityLabel={"Cancel request "+r.id.slice(0,8)} onPress={()=>Alert.alert("Cancel request?","This will release any active stock hold.",[{text:"Keep",style:"cancel"},{text:"Cancel request",onPress:()=>void run(async()=>{const result=await api.cancelPickupRequest(userId,r.id,r.revision);if(mounted.current){setOrders(old=>old.map(x=>x.id===r.id?result.request:x));onRefreshStock(r.storefrontId);}})}])}>Cancel request</Button>:null}</View>):<Text style={styles.meta}>Refresh to load your request history.</Text>}
 </>}
 {error?<Banner tone="danger" message={error}/>:null}{notice?<Banner tone="info" message={notice}/>:null}
 </Card>;
}
const styles=StyleSheet.create({heading:{fontSize:typography.section,fontWeight:typography.weightBold,color:colors.textStrong},name:{fontSize:typography.supporting,fontWeight:typography.weightBold,color:colors.textStrong},meta:{fontSize:typography.meta,color:colors.textMuted},line:{flexDirection:"row",alignItems:"center",justifyContent:"space-between",gap:spacing.s2,flexWrap:"wrap"},flex:{flex:1},cartLine:{paddingVertical:spacing.s3,gap:spacing.s2,borderBottomWidth:1,borderColor:colors.border}});
