import {withTransaction,type DatabasePool} from "../db.js";

const PLATFORMS=["WEB","WINDOWS","MACOS","ANDROID","IOS"] as const;
const CHANNELS=["STABLE","BETA","INTERNAL"] as const;
type Version=[number,number,number];
function parseVersion(raw:unknown):Version|null{
 if(typeof raw!=="string"||raw.length>48||! /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(raw))return null;
 const result=raw.split(".").map(Number);
 return result.every(Number.isSafeInteger)?result as Version:null;
}
export function compareRecordedVersions(a:unknown,b:unknown):number|null{
 const first=parseVersion(a),second=parseVersion(b);
 if(!first||!second)return null;
 for(let i=0;i<3;i++){if(first[i]!<second[i]!)return -1;if(first[i]!>second[i]!)return 1;}
 return 0;
}
type Release={platform:string;release_channel:string;version:string;minimum_supported_version:string|null;rollout_percent:string;released_at:Date|null};
type Devices={platform:string;release_channel:string;app_version:string;count:string};
function safeCount(raw:string){
 const n=Number(raw);
 if(!Number.isSafeInteger(n)||n<0)throw Error("Invalid device count");
 return n;
}
/** Advisory only. Never infer a mandatory version from a draft, partial rollout,
 * ambiguous active registry, or unparseable client version. */
export function summarizeClientCompatibility(releases:Release[],devices:Devices[],checkedAt:Date){
 return PLATFORMS.flatMap(platform=>CHANNELS.map(channel=>{
  const active=releases.filter(r=>r.platform===platform&&r.release_channel===channel);
  const rows=devices.filter(d=>d.platform===platform&&d.release_channel===channel);
  const total=rows.reduce((sum,d)=>sum+safeCount(d.count),0);
  if(!Number.isSafeInteger(total))throw Error("Device count exceeds safe range");
  const result={platform,channel,registeredActiveDevices:total,activeReleaseCount:active.length,decision:"NO_ACTIVE_POLICY",
   activeVersion:null as string|null,minimumVersion:null as string|null,meetsMinimum:0,belowMinimum:0,uncomparable:0,unassessed:total};
  if(active.length===0)return result;
  if(active.length!==1)return {...result,decision:"AMBIGUOUS_ACTIVE_POLICY"};
  const r=active[0]!;
  if(Number(r.rollout_percent)!==100||!r.released_at||r.released_at>checkedAt||!parseVersion(r.version))
   return {...result,decision:"ACTIVE_POLICY_REVIEW"};
  if(r.minimum_supported_version===null)return {...result,activeVersion:r.version,decision:"NO_MINIMUM_DECLARED"};
  const comparison=compareRecordedVersions(r.minimum_supported_version,r.version);
  if(comparison===null||comparison>0)return {...result,activeVersion:r.version,decision:"INVALID_MINIMUM"};
  let meetsMinimum=0,belowMinimum=0,uncomparable=0;
  for(const d of rows){
   const count=safeCount(d.count),cmp=compareRecordedVersions(d.app_version,r.minimum_supported_version);
   if(cmp===null)uncomparable+=count;
   else if(cmp<0)belowMinimum+=count;
   else meetsMinimum+=count;
  }
  return {...result,activeVersion:r.version,minimumVersion:r.minimum_supported_version,decision:"ADVISORY_ONLY",meetsMinimum,belowMinimum,uncomparable,unassessed:0};
 }));
}
export async function getClientCompatibilityReview(pool:DatabasePool){
 return withTransaction(pool,async client=>{
  await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
  const checkedAt=(await client.query<{at:Date}>("SELECT now() AS at")).rows[0]!.at;
  const releases=await client.query<Release>(`
   SELECT platform,release_channel,version,minimum_supported_version,rollout_percent::text,released_at
   FROM client_releases WHERE status='ACTIVE'
  `);
  const devices=await client.query<Devices>(`
   SELECT d.platform,d.release_channel,d.app_version,count(*)::text AS count
   FROM registered_devices d JOIN businesses b ON b.id=d.business_id
   WHERE d.status='ACTIVE' AND b.status<>'CLOSED'
   GROUP BY d.platform,d.release_channel,d.app_version
  `);
  return {checkedAt:checkedAt.toISOString(),groups:summarizeClientCompatibility(releases.rows,devices.rows,checkedAt),enforced:false,
   notice:"Recorded device versions and registry metadata only. This review does not certify a build, determine device-local pending transactions, or block access or synchronization."};
 });
}
