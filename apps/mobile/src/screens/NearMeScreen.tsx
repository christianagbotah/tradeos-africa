import {useEffect,useRef,useState} from "react";
import {NativePickupPanel} from "./NativePickupPanel";
import {NativeDeliveryQuotePanel} from "./NativeDeliveryQuotePanel";
import {ScrollView,StyleSheet,Text,View,Pressable} from "react-native";
import {MARKETPLACE_CATEGORIES,type MarketplaceDetailResponse,type PublicStorefront} from "@tradeos/contracts";
import type {MobileApiClient} from "../api-client";
import {Button} from "../components/Button";
import {Card} from "../components/Card";
import {Input} from "../components/Input";
import {Banner} from "../components/Banner";
import {colors,spacing,radius,typography} from "../theme";
const categoryLabel=(key:string)=>MARKETPLACE_CATEGORIES.find(([id])=>id===key)?.[1]??"Local business";
const price=(minor:number,currency:string)=>(currency==="GHS"?"₵":currency+" ")+(minor/100).toLocaleString("en-GH",{minimumFractionDigits:2,maximumFractionDigits:2});
const fulfilment=(s:PublicStorefront)=>[s.pickup?"Pickup":null,s.delivery?"Delivery offered":null,s.visit?"Visit":null].filter(Boolean).join(" · ");
export function NearMeScreen({api,online,onBack,userId}:{api:MobileApiClient;online:boolean;onBack:()=>void;userId:string|null}){
 const [term,setTerm]=useState(""),[locality,setLocality]=useState(""),[category,setCategory]=useState("");
 const [filters,setFilters]=useState({search:"",locality:"",category:""}),[rows,setRows]=useState<PublicStorefront[]>([]),[cursor,setCursor]=useState<string|null>(null);
 const [detail,setDetail]=useState<MarketplaceDetailResponse|null>(null),[loading,setLoading]=useState(false),[error,setError]=useState("");
 const detailId=useRef<string|null>(null);detailId.current=detail?.storefront.id??null;
 const generation=useRef(0),connected=useRef(online);connected.current=online;
 async function search(next:typeof filters,after?:string){
  detailId.current=null;const request=++generation.current;
  setDetail(null);setError("");setLoading(true);
  if(!after){setRows([]);setCursor(null);}
  if(!connected.current){setLoading(false);return;}
  try{
   const result=await api.searchPublicStorefronts({...next,...(after?{after}:{})});
   if(request!==generation.current||!connected.current)return;
   setRows(old=>after?[...old,...result.storefronts.filter(s=>!old.some(o=>o.id===s.id))]:result.storefronts);
   setCursor(result.nextCursor);
  }catch(e){if(request===generation.current)setError(e instanceof Error?e.message:"Local businesses unavailable.");}
  finally{if(request===generation.current)setLoading(false);}
 }
 async function open(s:PublicStorefront){
  if(!connected.current)return;
  detailId.current=null;const request=++generation.current;setLoading(true);setError("");setDetail(null);
  try{const data=await api.getPublicStorefront(s.id);if(request===generation.current&&connected.current)setDetail(data);}
  catch(e){if(request===generation.current)setError(e instanceof Error?e.message:"Storefront unavailable.");}
  finally{if(request===generation.current)setLoading(false);}
 }
 useEffect(()=>{setDetail(null);setRows([]);setCursor(null);if(online)void search(filters);else setLoading(false);return()=>{generation.current++;};},[api,online]);
 async function refreshStock(storeId:string){if(!connected.current||detailId.current!==storeId)return;const request=++generation.current;try{const data=await api.getPublicStorefront(storeId);if(request===generation.current&&connected.current&&detailId.current===storeId)setDetail(data);}catch(e){if(request===generation.current)setError(e instanceof Error?e.message:"Stock refresh failed.");}}
 const run=(next:typeof filters)=>{setFilters(next);void search(next);};
 return <ScrollView style={styles.canvas} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
  <Button variant="ghost" size="compact" accessibilityLabel="Back to TradeOS" onPress={onBack}>← Back to TradeOS</Button>
  <View style={styles.hero}><Text style={styles.eyebrow}>TRADEOS AFRICA · NEAR ME</Text><Text style={styles.heroTitle}>Everything nearby.</Text><Text style={styles.heroText}>Discover local food, shops and services.</Text></View>
  {!online?<Banner tone="warning" message="Connect to browse current published prices. Offline business records are unaffected."/>:null}
  {error?<Banner tone="danger" message={error}/>:null}
  {detail&&online?<Card padding="comfortable">
   <Button variant="secondary" accessibilityLabel="Back to local businesses" onPress={()=>{generation.current++;setDetail(null);setError("");}}>Back to businesses</Button>
   <Text style={styles.meta}>{categoryLabel(detail.storefront.category)} · {detail.storefront.locality}</Text>
   <Text style={styles.heading}>{detail.storefront.name}</Text><Text style={styles.body}>{detail.storefront.description}</Text>
   <Text style={styles.meta}>{fulfilment(detail.storefront)}</Text>
   <Text style={styles.heading}>Published prices</Text>
   {detail.units.map(u=><View style={styles.line} key={u.id}><View style={styles.flex}><Text style={styles.name}>{u.name}</Text><Text style={styles.meta}>{u.unitLabel}{u.kind==="SERVICE"?"":u.availableQuantity==null?" · Availability unverified":u.availableQuantity===0?" · Out of stock":" · "+(u.availableQuantity===99?"99+ available (max 99 per request)":u.availableQuantity+" available to order")}</Text></View><Text style={styles.name}>{price(u.priceMinor,detail.storefront.currencyCode)}</Text></View>)}
   {!detail.units.length?<Text style={styles.body}>No current published prices.</Text>:null}
   <Banner tone="info" message="Current orderable quantities are checked again at submission. Payments are not enabled."/>
  </Card>:<>
   <Card padding="comfortable">
    <Input label="Business name" value={term} onChangeText={setTerm} maxLength={100} placeholder="e.g. Waakye kitchen"/>
    <Input label="Community" value={locality} onChangeText={setLocality} maxLength={100} placeholder="e.g. Adenta"/>
    <Text style={styles.meta}>Search by community. GPS discovery will follow after location validation.</Text>
    <Button fullWidth disabled={!online} loading={loading} accessibilityLabel="Search local businesses" onPress={()=>run({search:term,locality,category})}>Search businesses</Button>
   </Card>
   <View style={styles.categories}>{[["","All"],...MARKETPLACE_CATEGORIES].map(([key,label])=><Pressable key={key} accessibilityRole="button" accessibilityState={{selected:category===key,disabled:!online}} disabled={!online} style={[styles.chip,category===key&&styles.selected]} onPress={()=>{setCategory(key);run({search:term,locality,category:key});}}><Text style={styles.name}>{label}</Text></Pressable>)}</View>
   <Text style={styles.heading}>Local businesses</Text>
   {!loading&&!error&&online&&!rows.length?<Text style={styles.body}>No published businesses match your search.</Text>:null}
   {online?rows.map(s=><Card key={s.id} padding="comfortable"><Text style={styles.meta}>{categoryLabel(s.category)} · {s.locality}</Text><Text style={styles.heading}>{s.name}</Text><Text style={styles.body}>{s.description}</Text><Text style={styles.meta}>{fulfilment(s)}</Text><Button variant="secondary" disabled={loading} accessibilityLabel={"View "+s.name} onPress={()=>void open(s)}>View storefront</Button></Card>):null}
   {cursor&&online?<Button variant="secondary" disabled={loading} accessibilityLabel="Load more businesses" onPress={()=>void search(filters,cursor)}>Load more</Button>:null}
  </>}
  <NativePickupPanel key={userId??"guest"} api={api} userId={userId} online={online} detail={detail} onBack={onBack} onRefreshStock={id=>void refreshStock(id)}/>
  <NativeDeliveryQuotePanel key={"quote:"+(userId??"guest")} api={api} userId={userId} online={online} detail={detail} onBack={onBack} onRefreshStock={id=>void refreshStock(id)}/>
 </ScrollView>;
}
const styles=StyleSheet.create({
 canvas:{flex:1,backgroundColor:colors.canvas},content:{padding:spacing.s4,gap:spacing.s3,paddingBottom:spacing.s8},
 hero:{backgroundColor:colors.positive,borderRadius:radius.lg,padding:spacing.s5,gap:spacing.s2},eyebrow:{fontSize:typography.meta,fontWeight:typography.weightBold,color:colors.textInverse},
 heroTitle:{fontSize:typography.page,fontWeight:typography.weightHeavy,color:colors.textInverse},heroText:{fontSize:typography.supporting,color:colors.textInverse},
 heading:{fontSize:typography.section,fontWeight:typography.weightBold,color:colors.textStrong},name:{fontSize:typography.supporting,fontWeight:typography.weightBold,color:colors.textStrong},
 meta:{fontSize:typography.meta,color:colors.textMuted},body:{fontSize:typography.supporting,color:colors.text,lineHeight:typography.supportingLine},
 categories:{flexDirection:"row",flexWrap:"wrap",gap:spacing.s2},chip:{padding:spacing.s3,borderRadius:radius.sm,borderColor:colors.border,borderWidth:1,backgroundColor:colors.surface},selected:{backgroundColor:colors.positiveSoft,borderColor:colors.positive},
 line:{flexDirection:"row",alignItems:"center",justifyContent:"space-between",gap:spacing.s3,paddingVertical:spacing.s2,borderBottomWidth:1,borderColor:colors.border},flex:{flex:1}
});
