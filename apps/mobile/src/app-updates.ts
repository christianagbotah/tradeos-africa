export const updateRepository="christianagbotah/tradeos-africa";
export const updateFeed="https://api.github.com/repos/"+updateRepository+"/releases?per_page=100";
const apkName="TradeOS-Africa-Update.apk";
const validDigest=(v:unknown):v is string=>typeof v==="string"&&/^sha256:[a-f0-9]{64}$/.test(v);
export type AndroidUpdate=Readonly<{build:number;commit:string;url:string;size:number;tag:string;digest:string;checksumDigest:string}>;
export function sameAndroidUpdate(a:AndroidUpdate|null,b:AndroidUpdate|null):boolean{
 return a!==null&&b!==null&&a.build===b.build&&a.commit===b.commit&&a.tag===b.tag&&a.url===b.url&&a.size===b.size&&a.digest===b.digest&&a.checksumDigest===b.checksumDigest;
}
type Release={tag_name?:unknown;draft?:unknown;prerelease?:unknown;target_commitish?:unknown;assets?:unknown};
export function installedUpdateBuild(raw:string|undefined):number|null{
 if(!raw||!/^[1-9]\d*$/.test(raw))return null;
 const n=Number(raw);return Number.isSafeInteger(n)&&n>=10000&&n<2100000000?n:null;
}
export function selectAndroidUpdate(input:unknown,installed:number):AndroidUpdate|null{
 if(!Array.isArray(input)||input.length>100||installedUpdateBuild(String(installed))===null)throw new Error("Invalid release feed or installed build.");
 const matches:AndroidUpdate[]=[];
 for(const raw of input){
  if(!raw||typeof raw!=="object")continue;
  const r=raw as Release;
  if(r.draft!==false||r.prerelease!==true||typeof r.tag_name!=="string"||!Array.isArray(r.assets)||r.assets.length!==2)continue;
  const match=/^android-update-preview-(\d+)-([a-f0-9]{12})$/.exec(r.tag_name);
  if(!match)continue;
  const build=installedUpdateBuild(match[1]);if(build===null||build<=installed)continue;
  if(typeof r.target_commitish!=="string"||!(/^[a-f0-9]{40}$/.test(r.target_commitish))||!r.target_commitish.startsWith(match[2]!))continue;
  const url="https://github.com/"+updateRepository+"/releases/download/"+r.tag_name+"/"+apkName;
  const assets=r.assets.filter((a:unknown)=>a&&typeof a==="object"&&(a as Record<string,unknown>).name===apkName) as Record<string,unknown>[];
  if(assets.length!==1)continue;
  const asset=assets[0];
  if(!asset||asset.browser_download_url!==url||asset.state!=="uploaded"||typeof asset.size!=="number"||!Number.isSafeInteger(asset.size)||asset.size<1_000_000||asset.size>500_000_000)continue;
  if(!validDigest(asset.digest))continue;
  const checksums=r.assets.filter((a:unknown)=>a&&typeof a==="object"&&(a as Record<string,unknown>).name==="SHA256SUMS.txt") as Record<string,unknown>[];
  const checksumUrl="https://github.com/"+updateRepository+"/releases/download/"+r.tag_name+"/SHA256SUMS.txt";
  const checksum=checksums[0];
  if(checksums.length!==1||!checksum||checksum.state!=="uploaded"||checksum.browser_download_url!==checksumUrl||!validDigest(checksum.digest)||typeof checksum.size!=="number"||!Number.isSafeInteger(checksum.size)||checksum.size<64||checksum.size>4096)continue;
  matches.push(Object.freeze({build,commit:r.target_commitish,url,size:asset.size,tag:r.tag_name,digest:asset.digest,checksumDigest:checksum.digest}));
 }
 const latest=matches.sort((a,b)=>b.build-a.build)[0];
 // A build number must identify one unambiguous package. Never choose an
 // arbitrary download when two release records disagree about that build.
 if(latest&&matches.some(candidate=>candidate.build===latest.build&&!sameAndroidUpdate(candidate,latest)))
  throw new Error("Conflicting Android update releases.");
 return latest??null;
}
export async function checkAndroidUpdate(installed:number,fetcher:typeof fetch=fetch){
 const controller=new AbortController();
 const timer=setTimeout(()=>controller.abort(),12000);
 try{
  const response=await fetcher(updateFeed,{headers:{Accept:"application/vnd.github+json"},signal:controller.signal});
  if(!response.ok)throw new Error("Update service unavailable.");
  return selectAndroidUpdate(await response.json(),installed);
 }finally{clearTimeout(timer);}
}
// Both automatic and manual panels use one in-flight request and one short-lived
// successful result. A failed refresh invalidates the previous result.
type CachedUpdate={build:number;checkedAt:number;update:AndroidUpdate|null};
// Separate the cache from transport so interleaved requests and wall-clock
// changes can be tested without exposing mutable shared state to the UI.
export function createAndroidUpdateChecker(check: (build:number)=>Promise<AndroidUpdate|null>, now:()=>number=Date.now){
 let cache:CachedUpdate|null=null;
 let inFlight:{build:number;promise:Promise<AndroidUpdate|null>}|null=null;
 let generation=0;
 return (build:number,force=false):Promise<AndroidUpdate|null>=>{
  if(installedUpdateBuild(String(build))===null)return Promise.reject(new Error("Invalid installed build."));
  if(inFlight?.build===build)return inFlight.promise;
  const age=cache?now()-cache.checkedAt:Infinity;
  if(!force&&cache?.build===build&&age>=0&&age<3600000)return Promise.resolve(cache.update);
  const request=++generation;
  const promise=Promise.resolve().then(()=>check(build)).then(update=>{
   const immutable=update?Object.freeze({...update}):null;
   if(request===generation)cache={build,checkedAt:now(),update:immutable};
   return immutable;
  }).catch(error=>{if(request===generation)cache=null;throw error;})
   .finally(()=>{if(inFlight?.promise===promise)inFlight=null;});
  inFlight={build,promise};return promise;
 };
}
export const getSharedAndroidUpdate=createAndroidUpdateChecker(checkAndroidUpdate);
export function canOfferUpdate(online:boolean,cart:number,pending:number,busy:boolean,failed=0,blocked=0){
 return online&&cart===0&&pending===0&&!busy&&failed===0&&blocked===0;
}
