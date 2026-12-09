import {useCallback,useEffect,useRef,useState} from "react";
import {ActivityIndicator,StyleSheet,Text,View} from "react-native";
import {formatMoney,type BusinessBriefing,type BusinessBriefingRange} from "@tradeos/contracts";
import type {MobileApiClient} from "../api-client";
import {Card} from "../components/Card";
import {Button} from "../components/Button";
import {Banner} from "../components/Banner";
import {colors,spacing,typography} from "../theme";
import {validBriefing,BRIEFING_RANGES,formatBriefingEvidence,briefingDestination} from "../business-briefing";

type Props={api:Pick<MobileApiClient,"getBusinessBriefing">;userId:string;businessId:string;branchId:string;currencyCode:string;online:boolean;role:string;navigationBusy:boolean;onOpenAction:(href:string)=>void};
export function BusinessBriefingCard({api,userId,businessId,branchId,currencyCode,online,role,navigationBusy,onOpenAction}:Props){
 const [range,setRange]=useState<BusinessBriefingRange>("today"),[data,setData]=useState<BusinessBriefing|null>(null),[loading,setLoading]=useState(false),[error,setError]=useState(false);
 const generation=useRef(0);
 const refresh=useCallback(async()=>{
  const n=++generation.current;setData(null);setError(false);setLoading(false);
  if(!online)return;
  setLoading(true);
  try{
   const result=await api.getBusinessBriefing(userId,businessId,branchId,range);
   if(n!==generation.current)return;
   if(!validBriefing(result,businessId,branchId,currencyCode,range))throw Error("Unverified briefing");
   setData(result);
  }catch{if(n===generation.current)setError(true);}
  finally{if(n===generation.current)setLoading(false);}
 },[api,userId,businessId,branchId,currencyCode,range,online]);
 useEffect(()=>{void refresh();return()=>{++generation.current;}},[refresh]);
 const current=online&&data&&validBriefing(data,businessId,branchId,currencyCode,range)?data:null;
 const money=(n:number)=>formatMoney(n,currencyCode);
 return <Card style={styles.card}>
  <View style={styles.row}><Text accessibilityRole="header" style={styles.heading}>Business briefing</Text><Button size="compact" variant="secondary" accessibilityLabel="Refresh business briefing" disabled={!online||loading} onPress={()=>void refresh()}>Refresh</Button></View>
  <View style={styles.row}>{BRIEFING_RANGES.map(r=><Button key={r.value} size="compact" variant={range===r.value?"gold":"secondary"} accessibilityLabel={r.label+" briefing"} disabled={!online||loading} onPress={()=>setRange(r.value)}>{r.label}</Button>)}</View>
  {!online?<Text style={styles.muted}>Briefing unavailable offline. Continue recording sales as usual.</Text>:loading?<ActivityIndicator accessibilityLabel="Loading recorded business figures" color={colors.midnight}/>:error?<Banner tone="warning" message="Briefing unavailable. Sales and other operations are unaffected."/>:current?<><Text style={styles.heading}>{current.health.headline}</Text><Text style={styles.muted}>Data quality: {current.dataQuality.toLowerCase()} · Confidence: {current.health.confidence.toLowerCase()}</Text><Text style={styles.muted}>{current.dataQualityMessage}</Text><Text style={styles.muted}>Period: {new Date(current.period.from).toLocaleString("en-GH",{timeZone:current.period.timezone})} – {new Date(current.period.to).toLocaleString("en-GH",{timeZone:current.period.timezone})}</Text><Text style={styles.muted}>Updated {new Date(current.generatedAt).toLocaleString("en-GH",{timeZone:current.period.timezone})}</Text>
   <View style={styles.row}>{[["Net sales",current.metrics.netRevenueMinor],["Operating profit",current.metrics.operatingProfitMinor],["Cash balance",current.metrics.cashBalanceMinor],["Customers owe",current.metrics.receivablesMinor]].map(([label,value])=><View style={styles.metric} key={label}><Text style={styles.muted}>{label}</Text><Text style={styles.heading}>{money(Number(value))}</Text></View>)}</View>
   {current.dataQuality!=="INSUFFICIENT"&&current.actions.length>0?<><Text style={styles.heading}>What needs attention</Text>{current.actions.map(a=><View key={a.code} style={styles.action}><Text style={styles.muted}>{a.priority.toLowerCase()} priority</Text><Text style={styles.heading}>{a.title}</Text><Text style={styles.muted}>{a.reason}</Text>{a.evidence.map(e=><Text key={e.key} style={styles.muted}>{e.label}: {formatBriefingEvidence(e,currencyCode)}</Text>)}<Text style={styles.muted}>{a.action}</Text>{briefingDestination(a.href,role)?<Button variant="secondary" size="compact" disabled={navigationBusy||!online} accessibilityLabel={briefingDestination(a.href,role)!.label} onPress={()=>onOpenAction(a.href)}>{briefingDestination(a.href,role)!.label}</Button>:null}</View>)}</>:null}
   {current.dataQuality==="INSUFFICIENT"?<Text style={styles.muted}>Record more sales and expenses before relying on recommendations.</Text>:current.actions.length===0?<Text style={styles.muted}>No specific action flagged. Review your financial reports for the full picture.</Text>:null}
   <Text style={styles.heading}>Reading your numbers</Text><Text style={styles.muted}>{current.metrics.salesCount.toLocaleString("en-GH")} sales · {current.metrics.returnCount.toLocaleString("en-GH")} returns</Text><Text style={styles.muted}>Net cash movement: {money(current.metrics.netCashMovementMinor)}</Text><Text style={styles.muted}>Supplier balances: {money(current.metrics.payablesMinor)}</Text>
   {!current.inventorySnapshotAligned?<Text style={styles.muted}>Inventory is a current snapshot, not necessarily the report period-end position.</Text>:null}
  </>:<Text style={styles.muted}>No verified briefing yet.</Text>}
 </Card>;
}
const styles=StyleSheet.create({card:{gap:spacing.s2},row:{flexDirection:"row",alignItems:"center",flexWrap:"wrap",justifyContent:"space-between",gap:spacing.s2},heading:{fontSize:typography.supporting,fontWeight:typography.weightBold,color:colors.textStrong},muted:{fontSize:typography.meta,lineHeight:typography.metaLine,color:colors.textMuted},metric:{flexBasis:"45%",flexGrow:1,minWidth:100,padding:spacing.s2,backgroundColor:colors.surfaceSoft},action:{borderTopWidth:1,borderTopColor:colors.border,paddingTop:spacing.s2,gap:spacing.s1}});
