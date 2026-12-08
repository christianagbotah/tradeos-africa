export function reviewTipCustody(receivedMinor:number,paidMinor:number){
 if(![receivedMinor,paidMinor].every(n=>Number.isSafeInteger(n)&&n>=0)||paidMinor>receivedMinor)throw Error("Invalid staff tip custody");
 return {receivedMinor,paidMinor,liabilityMinor:receivedMinor-paidMinor,salesRevenueMinor:0,expenseMinor:0};
}
