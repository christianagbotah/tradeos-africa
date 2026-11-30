import {formatMoney,formatMoneyInput,getCurrencyMeta,parseMoneyInput} from "@tradeos/contracts";

/** Admin displays use the same exact currency exponents as merchant screens. */
export function formatAdminMoney(amount:number|null,currency:string):string{
 if(amount===null||!Number.isSafeInteger(amount)||!getCurrencyMeta(currency))return "Not available";
 return formatMoney(amount,currency);
}
export function planPriceInput(amount:number,currency:string):string{
 return formatMoneyInput(amount,currency)??"";
}
export function parsePlanPrice(value:string,currency:string):number|null{
 const normalized=value.trim();
 if(normalized.length>32||!/^\d+(?:\.\d+)?$/.test(normalized))return null;
 return parseMoneyInput(normalized,currency);
}
