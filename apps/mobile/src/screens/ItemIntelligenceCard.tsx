import {useEffect,useRef,useState} from "react";
import {Text,View} from "react-native";
import type {InventoryIntelligenceReport} from "@tradeos/contracts";
import type {MobileApiClient} from "../api-client";
import {Button} from "../components/Button";
import {colors,typography,spacing} from "../theme";
type Props={api:Pick<MobileApiClient,"getItemIntelligence">;userId:string;businessId:string;branchId:string;itemId:string;online:boolean};
export function ItemIntelligenceCard({api,userId,businessId,branchId,itemId,online}:Props){
 const [open,setOpen]=useState(false),[horizon,setHorizon]=useState<7|14|30>(14),[result,setResult]=useState<InventoryIntelligenceReport|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(false);
 const seq=useRef(0);
 useEffect(()=>{
  const n=++seq.current;setResult(null);setError(false);setBusy(false);
  if(open&&online){
   setBusy(true);
   void api.getItemIntelligence(userId,businessId,branchId,itemId,horizon).then(r=>{
    if(n!==seq.current)return;
    if(r.businessId!==businessId||r.branchId!==branchId||r.planningHorizonDays!==horizon||r.items.length!==1||r.items[0]?.itemId!==itemId||!Number.isFinite(r.items[0].available)||!Number.isFinite(r.items[0].netSold30Days))throw Error("Unverified item insights");
    setResult(r);
   }).catch(()=>{if(n===seq.current)setError(true);}).finally(()=>{if(n===seq.current)setBusy(false);});
  }
  return()=>{++seq.current;};
 },[api,userId,businessId,branchId,itemId,horizon,open,online]);
 const row=open&&online&&result?.planningHorizonDays===horizon&&result.items[0]?.itemId===itemId?result.items[0]:null;
 const muted={color:colors.textMuted,fontSize:typography.meta,lineHeight:typography.metaLine};
 return <View style={{gap:spacing.s2}}><Button size="compact" variant="secondary" accessibilityLabel={open?"Hide product insights":"Review product insights"} onPress={()=>setOpen(v=>!v)}>{open?"Hide product insights":"Review product insights"}</Button>
 {open?<><View style={{flexDirection:"row",flexWrap:"wrap",gap:spacing.s2}}>{([7,14,30] as const).map(h=><Button key={h} size="compact" variant={h===horizon?"gold":"secondary"} accessibilityLabel={h+" day planning scenario"} disabled={!online||busy} onPress={()=>setHorizon(h)}>{h} days</Button>)}</View>
 {!online?<Text style={muted}>Connect to view product insights.</Text>:busy?<Text style={muted}>Loading product history…</Text>:error?<Text style={muted}>Could not verify product insights. Close and reopen to retry.</Text>:row?<><Text style={muted}>{row.explanation}</Text><Text style={muted}>Physical stock: {row.available} {row.stockUnitCode} · Net sold in 30 days: {row.netSold30Days} {row.stockUnitCode}</Text><Text style={muted}>Confidence: {row.confidence.toLowerCase()}</Text>{row.suggestedReviewQuantity!==null?<Text style={muted}>Scenario shortfall: {row.suggestedReviewQuantity} {row.stockUnitCode}</Text>:null}<Text style={muted}>Scenario excludes reservations, incoming deliveries and safety stock. Review before ordering.</Text></>:null}</>:null}</View>;
}
