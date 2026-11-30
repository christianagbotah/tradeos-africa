import {Text,View} from "react-native";
import {summarizeListedObligations} from "@tradeos/contracts";
import {formatMoney} from "../lib/format";
import {colors,spacing,typography} from "../theme";
export function AccountObligationSummary({obligations,currencyCode,role,online}:{obligations:unknown;currencyCode:string;role:string;online:boolean}){
 if(!online||!["OWNER","ADMIN","MANAGER","ACCOUNTANT"].includes(role))return null;
 const summary=summarizeListedObligations(obligations,Date.now());
 return <View style={{gap:spacing.s1}} accessibilityLabel="Obligation overview">
  <Text style={{fontWeight:typography.weightBold,color:colors.textStrong}}>Obligation overview</Text>
  {summary?<><Text>Listed open ({summary.openCount}): {formatMoney(summary.openMinor,currencyCode)}</Text><Text>Past due ({summary.pastDueCount}): {formatMoney(summary.pastDueMinor,currencyCode)}</Text><Text style={{color:colors.textMuted,fontSize:typography.meta}}>Based on listed account obligations and device time, not the full account balance.</Text></>:<Text>Obligation detail could not be verified. Reload the account.</Text>}
 </View>;
}
