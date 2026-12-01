type Tokens={accessToken:string;refreshToken:string};
type Snapshot<T extends Tokens>={epoch:number;tokens:T};
type Store<T extends Tokens>={load:()=>Promise<T|null>;save:(tokens:T)=>Promise<void>;clear:()=>Promise<void>};
const same=(a:Tokens|null,b:Tokens)=>!!a&&a.accessToken===b.accessToken&&a.refreshToken===b.refreshToken;

/** Process-local session generation and serialized secure-store changes.
 * A response from an older login cannot adopt, clear or overwrite a newer
 * session. Only an observed same-generation rotation permits one 401 retry. */
export class NativeSessionFence<T extends Tokens>{
 private epoch=0;
 private transitioning=false;
 private blocked=false;
 private writeChain:Promise<void>=Promise.resolve();
 private rotation:{epoch:number;from:T;to:T}|null=null;
 private flight:{epoch:number;from:T;promise:Promise<Snapshot<T>>}|null=null;
 constructor(private readonly store:Store<T>,private readonly expired:()=>Error,private readonly missing:()=>Error=expired){}
 private check(epoch:number){
  if(this.epoch!==epoch||this.transitioning||this.blocked)throw this.expired();
 }
 private write<R>(fn:()=>Promise<R>):Promise<R>{
  const run=this.writeChain.then(fn,fn);
  this.writeChain=run.then(()=>undefined,()=>undefined);
  return run;
 }
 async capture():Promise<Snapshot<T>>{
  const epoch=this.epoch;
  if(this.transitioning)throw this.expired();
  if(this.blocked)throw this.missing();
  const tokens=await this.store.load();this.check(epoch);
  if(!tokens)throw this.missing();
  return {epoch,tokens};
 }
 async assert(snapshot:Snapshot<T>){
  this.check(snapshot.epoch);
  const current=await this.store.load();this.check(snapshot.epoch);
  if(!same(current,snapshot.tokens))throw this.expired();
 }
 async transition<R>(action:()=>Promise<{value:R;activate:boolean}>):Promise<R>{
  if(this.transitioning)throw this.expired();
  this.transitioning=true;this.blocked=true;++this.epoch;this.rotation=null;this.flight=null;
  try{
   await this.writeChain;
   const result=await action();
   if(result.activate)this.blocked=false;
   return result.value;
  }finally{this.transitioning=false;}
 }
 async invalidate(snapshot:Snapshot<T>){
  await this.write(async()=>{
   await this.assert(snapshot);
   this.blocked=true;++this.epoch;this.rotation=null;this.flight=null;
   await this.store.clear();
  });
 }
 async refresh(snapshot:Snapshot<T>,rotate:(refreshToken:string)=>Promise<T|null>):Promise<Snapshot<T>>{
  this.check(snapshot.epoch);
  const current=await this.store.load();this.check(snapshot.epoch);
  if(!current)throw this.expired();
  if(!same(current,snapshot.tokens)){
   const last=this.rotation;
   if(last?.epoch===snapshot.epoch&&same(last.from,snapshot.tokens)&&same(current,last.to))return {epoch:snapshot.epoch,tokens:current};
   throw this.expired();
  }
  if(this.flight?.epoch===snapshot.epoch&&same(this.flight.from,snapshot.tokens))return this.flight.promise;
  const promise=(async()=>{
   const tokens=await rotate(snapshot.tokens.refreshToken);
   if(!tokens){await this.invalidate(snapshot);throw this.expired();}
   return this.write(async()=>{
    await this.assert(snapshot);
    await this.store.save(tokens);
    this.check(snapshot.epoch);
    this.rotation={epoch:snapshot.epoch,from:snapshot.tokens,to:tokens};
    return {epoch:snapshot.epoch,tokens};
   });
  })();
  const flight={epoch:snapshot.epoch,from:snapshot.tokens,promise};this.flight=flight;
  try{return await promise;}finally{if(this.flight===flight)this.flight=null;}
 }
}
