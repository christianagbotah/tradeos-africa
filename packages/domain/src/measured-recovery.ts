/** Exact stock-weight and money partition for measured recovery. */
export function recoveryUnits(v:unknown):bigint{
 if(typeof v!=="number"||!Number.isFinite(v)||v<0||v>Number.MAX_SAFE_INTEGER/1e8)throw new Error("Invalid kilogram quantity");
 const n=Math.round(v*1e8);
 if(!Number.isSafeInteger(n)||n/1e8!==v)throw new Error("Quantity must use at most eight decimal places");
 return BigInt(n);
}
function minor(v:number){if(!Number.isSafeInteger(v)||v<0)throw new Error("Invalid inventory value");return BigInt(v);}
export function planMeasuredRecovery(input:{sourceKg:number;sourceValueMinor:number;inputKg:number;recoveredKg:number}){
 const source=recoveryUnits(input.sourceKg),used=recoveryUnits(input.inputKg),recovered=recoveryUnits(input.recoveredKg),value=minor(input.sourceValueMinor);
 if(used===0n||used>source||recovered>used)throw new Error("Recovery exceeds measured source stock or input weight");
 const inputValue=(value*used+source/2n)/source;
 const recoveredValue=(inputValue*recovered+used/2n)/used;
 return {inputKg:input.inputKg,recoveredKg:input.recoveredKg,wasteKg:Number(used-recovered)/1e8,inputValueMinor:Number(inputValue),recoveredValueMinor:Number(recoveredValue),lossMinor:Number(inputValue-recoveredValue)};
}
