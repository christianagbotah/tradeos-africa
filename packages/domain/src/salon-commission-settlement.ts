export function commissionSettlementReview(input:{retainedNetMinor:number;rateBps:number;approvedMinor:number;paidMinor:number;collected:boolean}){
 const {retainedNetMinor,rateBps,approvedMinor,paidMinor,collected}=input;
 if(![retainedNetMinor,rateBps,approvedMinor,paidMinor].every(n=>Number.isSafeInteger(n)&&n>=0)||rateBps>10000||paidMinor>approvedMinor||typeof collected!=="boolean")throw Error("Invalid commission settlement evidence");
 const currentMinor=Number((BigInt(retainedNetMinor)*BigInt(rateBps)+5000n)/10000n);
 return {currentMinor,approvalStale:approvedMinor>0&&paidMinor===0&&(!collected||approvedMinor!==currentMinor),overpaidMinor:Math.max(0,paidMinor-currentMinor),unpaidEstimateMinor:Math.max(0,currentMinor-paidMinor),payable:collected&&paidMinor===0&&approvedMinor>0&&approvedMinor===currentMinor};
}
