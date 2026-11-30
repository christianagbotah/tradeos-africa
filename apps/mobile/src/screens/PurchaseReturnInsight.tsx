import {Text,View} from "react-native";
import {validPurchaseReturnTotals} from "@tradeos/contracts";
import {formatMoney} from "@tradeos/contracts";
import {colors,spacing,typography} from "../theme";
export function PurchaseReturnInsight({totals,purchase,role,online}:{totals:unknown;purchase:{id:string;businessId:string;branchId:string;currencyCode:string;totalMinor:number};role:string;online:boolean}){
 if(!online||!["OWNER","ADMIN","MANAGER","ACCOUNTANT"].includes(role))return null;
 const s=validPurchaseReturnTotals(totals,purchase)?totals:null;
 const currencyCode=purchase.currencyCode;
 return <View style={{gap:spacing.s1}} accessibilityLabel="Purchase return insight"><Text style={{fontWeight:typography.weightBold,color:colors.textStrong}}>Purchase return insight</Text>
 {s?<><Text>Recorded supplier recovery: {formatMoney(s.recoveryMinor,currencyCode)}</Text><Text>Inventory value removed: {formatMoney(s.inventoryRemovedMinor,currencyCode)}</Text><Text>Recovery less inventory value: {formatMoney(s.varianceMinor,currencyCode)}</Text><Text>Receipt less recorded recovery: {formatMoney(s.receiptLessRecoveryMinor,currencyCode)}</Text><Text style={{color:colors.textMuted,fontSize:typography.meta}}>All {s.count} posted return cases. Not the outstanding supplier balance, cash paid, or current stock value.</Text></>:<Text>Return totals could not be verified.</Text>}</View>;
}
