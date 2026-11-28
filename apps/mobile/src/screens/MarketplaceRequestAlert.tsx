import {useEffect,useState} from "react";
import {AppState,Text} from "react-native";
import type {MobileApiClient} from "../api-client";
import type {PickupRequestSummary} from "@tradeos/contracts";
import {Card} from "../components/Card";
import {Button} from "../components/Button";
import {colors,typography} from "../theme";
export function MarketplaceRequestAlert({api,userId,businessId,branchId,onOpen}:{api:MobileApiClient;userId:string;businessId:string;branchId:string;onOpen:()=>void}){
 const [data,setData]=useState<PickupRequestSummary|null>(null);
 useEffect(()=>{
  let active=true,running=false,disabled=false;
  const refresh=async()=>{
   if(!active||running||disabled||AppState.currentState!=="active")return;
   running=true;
   try{const result=await api.merchantPickupSummary(userId,businessId,branchId);if(active)setData(result);}
   catch{if(active)setData(null);disabled=true;}
   finally{running=false;}
  };
  void refresh();
  const timer=setInterval(()=>void refresh(),30000);
  const sub=AppState.addEventListener("change",state=>{if(state==="active"){disabled=false;void refresh();}});
  return()=>{active=false;clearInterval(timer);sub.remove();};
 },[api,userId,businessId,branchId]);
 if(!data||data.businessId!==businessId||data.branchId!==branchId||data.pendingCount<=0)return null;
 return <Card padding="comfortable"><Text style={{color:colors.textStrong,fontSize:typography.section,fontWeight:typography.weightBold}}>New pickup requests</Text><Text accessibilityLiveRegion="polite" style={{color:colors.textMuted,fontSize:typography.supporting}}>{data.pendingCount} {data.pendingCount===1?"request needs":"requests need"} review. Last checked {new Date(data.checkedAt).toLocaleTimeString()}.</Text><Button accessibilityLabel="Open marketplace pickup inbox" onPress={onOpen}>Open inbox</Button></Card>;
}
