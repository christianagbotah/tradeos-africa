export function reviewContainerHandover(input:{expectedUsable:number;expectedDamaged:number;customerOutstanding:number;countedUsable:number;countedDamaged:number}){
 const {expectedUsable,expectedDamaged,customerOutstanding,countedUsable,countedDamaged}=input;
 if(![expectedUsable,expectedDamaged,customerOutstanding,countedUsable,countedDamaged].every(n=>Number.isSafeInteger(n)&&n>=0&&n<=1000000)||expectedUsable+expectedDamaged+customerOutstanding>1000000||countedUsable+countedDamaged>1000000)throw Error("Invalid physical handover counts");
 const usableVariance=countedUsable-expectedUsable,damagedVariance=countedDamaged-expectedDamaged;
 return {usableVariance,damagedVariance,totalVariance:usableVariance+damagedVariance,matched:usableVariance===0&&damagedVariance===0};
}
