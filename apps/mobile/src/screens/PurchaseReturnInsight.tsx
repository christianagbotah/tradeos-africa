import {Text,View} from "react-native";
import {summarizeListedPurchaseReturns} from "@tradeos/contracts";
import {formatMoney} from "../lib/format";
import {colors,spacing,typography} from "../theme";
export function PurchaseReturnInsight({returns,currencyCode,role,online}:{returns:unknown;currencyCode:string;role:string;online:boolean}){
 if(!online||!["OWNER","ADMIN","MANAGER","ACCOUNTANT"].includes(role))return null;
 const s=summarizeListedPurchaseReturns(returns);
 return <View style={{gap:spacing.s1}} accessibilityLabel="Purchase return insight"><Text style={{fontWeight:typography.weightBold,color:colors.textStrong}}>Purchase return insight</Text>
 {s?<><Text>Recorded supplier recovery: {formatMoney(s.recoveryMinor,currencyCode)}</Text><Text>Inventory value removed: {formatMoney(s.inventoryRemovedMinor,currencyCode)}</Text><Text>Recovery less inventory value: {formatMoney(s.varianceMinor,currencyCode)}</Text><Text style={{color:colors.textMuted,fontSize:typography.meta}}>{s.possiblyTruncated?"Latest 25 return cases only. ":"Listed return cases only. "}Not the outstanding supplier balance or current stock value.</Text></>:<Text>Return totals could not be verified.</Text>}</View>;
}
