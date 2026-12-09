/** UI readiness only. Server reauthentication, provider consent and revision
 * checks remain authoritative. Return a reason instead of a silent disabled button. */
export function credentialSaveBlock(input:{online:boolean;busy:boolean;vaultReady:boolean;missingFields:readonly string[];password:string;alreadySaved:boolean}):string|null{
 if(!input.online)return "Connect to the internet to save credentials.";
 if(input.busy)return "Another action is in progress.";
 if(!input.vaultReady)return "Secure credential storage is unavailable.";
 if(input.missingFields.length)return (input.alreadySaved?"Your credentials are saved. To replace them, enter ":"Enter ")+input.missingFields.join(", ")+".";
 if(!input.password)return "Enter your current TradeOS password to authorize saving.";
 return null;
}
export function normalizeGhanaTestNumber(value:string):string|null{
 const digits=value.replace(/[\s()-]/g,"").replace(/^\+/,"");
 const number=digits.startsWith("0")?"233"+digits.slice(1):digits;
 return /^233[0-9]{9}$/.test(number)?number:null;
}
export function smsTestBlock(input:{online:boolean;busy:boolean;vaultReady:boolean;canManage:boolean;saved:boolean;number:string;consent:boolean;password:string}):string|null{
 if(!input.canManage)return "Only a business owner or administrator can send a test.";
 if(!input.online)return "Connect to the internet to send the test.";
 if(input.busy)return "Another action is in progress.";
 if(!input.vaultReady)return "Secure credential storage is unavailable.";
 if(!input.saved)return "Save your Hubtel SMS credentials first.";
 if(!normalizeGhanaTestNumber(input.number))return "Enter a complete Ghana mobile number (024XXXXXXX or +23324XXXXXXX).";
 if(!input.consent)return "Tick the box confirming that you own or control this number.";
 if(!input.password)return "Enter your current TradeOS password in this test section.";
 return null;
}
