"use client";

import { confirmAction } from "../ui/action-dialog";
import { useActionFeedbackMessages } from "../ui/action-feedback";

import {useEffect,useRef,useState} from "react";
import {credentialSaveBlock,smsTestBlock,normalizeGhanaTestNumber} from "./provider-action-readiness";
import {getOfflineQueue} from "../../../lib/offline-sync";
import {readApiErrorMessage} from "../../../lib/auth-fetch";
import {Button} from "../ui/button";
import {useWorkspace} from "../workspace/use-workspace";

type Provider="ARKESEL"|"NALO"|"HUBTEL_SMS"|"TWILIO";
type Connection={providerCode:Provider;accountId:string|null;
  senderId:string;status:"SAVED_UNVERIFIED"|"REVOKED";
  revision:number;enabled:false;updatedAt:string};
type Snapshot={businessId:string;vaultReady:boolean;
  sendingEnabled:false;connections:Connection[];notice:string};
const PROVIDERS:readonly {
  code:Provider;name:string;secretLabel:string;accountLabel?:string;
  senderLabel:string;docs:string;hint:string;
}[]=[
  {code:"ARKESEL",name:"Arkesel",secretLabel:"SMS API key",
    senderLabel:"Approved Sender ID",docs:"https://developers.arkesel.com/",
    hint:"Create your SMS API key and register a sender ID in Arkesel."},
  {code:"NALO",name:"Nalo Solutions",secretLabel:"SMS API key",
    senderLabel:"Approved Sender ID",
    docs:"https://help.nalosolutions.com/en/requesting-sender-ids/",
    hint:"Use the SMS API key provided by Nalo and your approved sender ID."},
  {code:"HUBTEL_SMS",name:"Hubtel SMS",secretLabel:"SMS Client Secret",
    accountLabel:"SMS Client ID",senderLabel:"Approved Sender ID",
    docs:"https://code.hubtel.com/docs/guides/sms",
    hint:"SMS Client ID and Secret are different from payment API credentials."},
  {code:"TWILIO",name:"Twilio",secretLabel:"Auth Token",
    accountLabel:"Account SID",senderLabel:"Sender phone (E.164)",
    docs:"https://www.twilio.com/docs/messaging/quickstart",
    hint:"Use your Twilio Account SID, Auth Token, and an approved sender number."},
];
export function SmsProviderPanel(){
  const {session,role,queue}=useWorkspace();
  const businessId=session?.businessId??null;
  const online=queue.online;
  const canManage=role==="OWNER"||role==="ADMIN";
  const [provider,setProvider]=useState<Provider>("HUBTEL_SMS");
  const [data,setData]=useState<Snapshot|null>(null);
  const [apiSecret,setApiSecret]=useState("");
  const [senderId,setSenderId]=useState("");
  const [accountId,setAccountId]=useState("");
  const [password,setPassword]=useState("");
  const [showSecret,setShowSecret]=useState(false);
  const [busy,setBusy]=useState(false);
  const [loading,setLoading]=useState(false);
  const [refresh,setRefresh]=useState(0);
  const [error,setError]=useState<string|null>(null);
  const [message,setMessage]=useState<string|null>(null);
  useActionFeedbackMessages(message,error);
  const [testNumber,setTestNumber]=useState("");
  const [testPassword,setTestPassword]=useState("");
  const actionLock=useRef(false);
  const [confirmNumber,setConfirmNumber]=useState(false);
  const [testBusy,setTestBusy]=useState(false);
  const [testRequestId,setTestRequestId]=useState<string|null>(null);
  const [testResult,setTestResult]=useState<string|null>(null);
  const selected=PROVIDERS.find(x=>x.code===provider)!;
  const current=data?.connections.find(x=>x.providerCode===provider);
  const actionBusy=busy||testBusy;
  const missingFields=[...(!apiSecret.trim()?[selected.secretLabel]:[]),...(!senderId.trim()?[selected.senderLabel]:[]),...(selected.accountLabel&&!accountId.trim()?[selected.accountLabel]:[])];
  const saveBlock=credentialSaveBlock({online,busy:actionBusy,vaultReady:data?.vaultReady===true,missingFields,password,alreadySaved:current?.status==="SAVED_UNVERIFIED"});
  const testBlock=smsTestBlock({online,busy:actionBusy,vaultReady:data?.vaultReady===true,canManage,saved:provider==="HUBTEL_SMS"&&current?.status==="SAVED_UNVERIFIED",number:testNumber,consent:confirmNumber,password:testPassword});

  useEffect(()=>{
    setData(null);setError(null);setApiSecret("");setPassword("");setTestPassword("");
    if(!businessId||!online||!canManage){setLoading(false);return;}
    let active=true;setLoading(true);
    void getOfflineQueue().authenticatedFetch(
      "/v1/businesses/"+encodeURIComponent(businessId)+
      "/sms-providers/connections").then(async response=>{
        if(!response.ok)throw new Error(await readApiErrorMessage(response));
        const snapshot=await response.json() as Snapshot;
        if(snapshot.businessId!==businessId||snapshot.sendingEnabled!==false)
          throw new Error("Messaging configuration did not match the business.");
        if(active)setData(snapshot);
      }).catch(e=>{if(active)setError(e instanceof Error?e.message:
        "Could not load SMS settings.");}).finally(()=>{if(active)setLoading(false);});
    return ()=>{active=false;};
  },[businessId,online,canManage,refresh]);

  useEffect(()=>{
    setTestNumber("");setConfirmNumber(false);setTestRequestId(null);
    setTestResult(null);setTestPassword("");setMessage(null);setError(null);setShowSecret(false);
  },[businessId,provider,online,canManage]);

  useEffect(()=>{
    const record=data?.connections.find(x=>x.providerCode===provider);
    setSenderId(record?.senderId??"");setAccountId(record?.accountId??"");
    setApiSecret("");setPassword("");setTestPassword("");
  },[data,provider]);

  async function mutate(kind:"save"|"revoke"){
    if(!businessId||!online||!canManage||!data||actionBusy||actionLock.current||!password)return;
    if(kind==="save"&&saveBlock)return;
    if(kind==="revoke"&&(!current||current.status==="REVOKED"))return;
    actionLock.current=true;setBusy(true);setError(null);setMessage(null);
    try{
      if(kind==="revoke"&&!await confirmAction("Revoke this SMS API credential?"))return;
      const response=await getOfflineQueue().authenticatedFetch(
        "/v1/businesses/"+encodeURIComponent(businessId)+
        "/sms-providers/connections/"+provider,{
          method:kind==="save"?"PUT":"DELETE",
          headers:{"Content-Type":"application/json"},
          body:JSON.stringify(kind==="save"?{
            apiSecret,senderId,accountId:selected.accountLabel?accountId:null,
            expectedRevision:current?.revision??0,currentPassword:password,
          }:{
            expectedRevision:current?.revision??0,currentPassword:password,
          }),
        });
      if(!response.ok)throw new Error(await readApiErrorMessage(response));
      setMessage(kind==="save"?
        "SMS API credentials encrypted and saved. Sending is not yet enabled.":
        "SMS API credential revoked. Sending remains disabled.");
      setApiSecret("");setPassword("");
      setRefresh(x=>x+1);
    }catch(e){setError(e instanceof Error?e.message:
      "Could not save SMS connection.");}
    finally{actionLock.current=false;setBusy(false);setPassword("");}
  }
  async function sendOneHubtelSmsTest(){
    if(!businessId||testBlock||actionLock.current)return;
    const recipient=normalizeGhanaTestNumber(testNumber);
    if(!recipient)return;
    actionLock.current=true;setTestBusy(true);setError(null);setTestResult(null);
    try{
      if(!await confirmAction("Send ONE Hubtel SMS to your own test number? "+
        "Hubtel may charge your SMS account. This does not enable bulk SMS."))return;
      const id=testRequestId??crypto.randomUUID();
      setTestRequestId(id);
      const response=await getOfflineQueue().authenticatedFetch(
        "/v1/businesses/"+encodeURIComponent(businessId)+
        "/sms-providers/HUBTEL_SMS/test-send",{
          method:"POST",headers:{"Content-Type":"application/json"},
          body:JSON.stringify({clientRequestId:id,recipient,
            confirmOwnership:true,currentPassword:testPassword}),
        });
      if(!response.ok)throw new Error(await readApiErrorMessage(response));
      const payload=await response.json() as {test:{state:string;
        providerMessageId:string|null;delivered:false};replayed:boolean};
      setTestResult(payload.test.state==="ACCEPTED"?
        "Hubtel accepted one SMS for delivery"+
        (payload.test.providerMessageId?
          " (message ID: "+payload.test.providerMessageId+")":"")+
        ". Delivery is not yet confirmed.":
        "Provider outcome unknown. Do not send again; check Hubtel SMS portal.");
    }catch(e){setError(e instanceof Error?e.message:
      "Hubtel SMS test could not be completed. Avoid retrying until reviewed.");}
    finally{actionLock.current=false;setTestBusy(false);setTestPassword("");}
  }
  if(!session)return null;
  return <section className="tos-settings__panel" aria-label="SMS and messaging providers"
    style={{display:"grid",gap:16,minWidth:0}}>
    <div>
      <p className="tos-settings__eyebrow">COMMUNICATIONS</p>
      <h2>SMS & messaging providers</h2>
      <p>Enter this business's own SMS API credentials. TradeOS encrypts
        them separately from payment gateway credentials.</p>
    </div>
    {!canManage?<p className="tos-callout">Only the business owner or
      administrator can manage messaging credentials.</p>:null}
    {!online?<p className="tos-callout">Connect to the internet to manage
      sensitive API credentials.</p>:null}
    {loading?<p role="status">Loading messaging connections…</p>:null}
    {error?<p className="tos-banner tos-banner--danger" role="alert">{error}</p>:null}
    {canManage&&data?<div style={{display:"grid",gap:12,
      maxWidth:680,minWidth:0}}>
      <label htmlFor="sms-provider-select">SMS service provider</label>
      <select id="sms-provider-select" className="tos-input" value={provider}
        disabled={!online||actionBusy}
        onChange={e=>setProvider(e.target.value as Provider)}>
        {PROVIDERS.map(x=><option value={x.code} key={x.code}>{x.name}</option>)}
      </select>
      {provider==="HUBTEL_SMS"?<p className="tos-callout">
        <strong>Hubtel SMS setup is here, not on a help page.</strong>
        Enter your Hubtel SMS Client ID, SMS Client Secret and approved Sender ID.
        Save the encrypted connection, then use the one-message test below.
        Payment API credentials are separate under Settings → Payment providers.
      </p>:<p>{selected.hint} <a href={selected.docs} target="_blank"
        rel="noopener noreferrer">Open provider instructions</a></p>}
      <p>Status: <strong>{!current?"No credentials saved":
        current.status==="REVOKED"?"Revoked":
          "Credentials saved — account not verified"}</strong>.
        SMS sending: <strong>Not enabled</strong>.</p>
      {!data.vaultReady?<p role="alert" className="tos-callout">
        TradeOS encrypted credential storage is not yet provisioned
        by the platform administrator. The API key field is temporarily
        disabled to avoid storing secrets insecurely.</p>:null}
      {selected.accountLabel?<><label htmlFor="sms-account-id">
        {selected.accountLabel}</label>
        <input id="sms-account-id" className="tos-input" value={accountId}
          maxLength={128} disabled={actionBusy||!online||!data.vaultReady}
          placeholder={selected.code==="TWILIO"?"AC…":"Your SMS client ID"}
          onChange={e=>setAccountId(e.target.value)}/></>:null}
      <label htmlFor="sms-sender-id">{selected.senderLabel}</label>
      <input id="sms-sender-id" className="tos-input" value={senderId}
        maxLength={40} disabled={actionBusy||!online||!data.vaultReady}
        placeholder={provider==="TWILIO"?"+233XXXXXXXXX":"Your approved brand name"}
        onChange={e=>setSenderId(e.target.value)}/>
      <label htmlFor="sms-api-secret">{selected.secretLabel}</label>
      <div style={{display:"flex",gap:8,minWidth:0,flexWrap:"wrap"}}>
        <input id="sms-api-secret" className="tos-input"
          style={{flex:"1 1 240px",minWidth:0}}
          type={showSecret?"text":"password"} autoComplete="off"
          maxLength={256} value={apiSecret}
          disabled={actionBusy||!online||!data.vaultReady}
          placeholder={current?.status==="SAVED_UNVERIFIED"?"Saved securely — enter a new secret only to replace":"Paste API secret from provider dashboard"}
          onChange={e=>setApiSecret(e.target.value)}/>
        <Button type="button" variant="outline"
          onClick={()=>setShowSecret(x=>!x)}>
          {showSecret?"Hide":"Show"}
        </Button>
      </div>
      <label htmlFor="sms-account-password">Current TradeOS password
        (authorize sensitive change)</label>
      <input id="sms-account-password" className="tos-input" type="password"
        autoComplete="current-password" maxLength={200}
        value={password} disabled={actionBusy||!online}
        onChange={e=>setPassword(e.target.value)}/>
      <div style={{display:"flex",gap:10,flexWrap:"wrap"}}>
        <Button type="button" variant="primary" loading={busy}
          disabled={Boolean(saveBlock)} aria-describedby="sms-save-readiness"
          onClick={()=>void mutate("save")}>Save encrypted credentials</Button>
        <Button type="button" variant="outline"
          disabled={actionBusy||!online||!password||!current||
            current.status==="REVOKED"}
          onClick={()=>void mutate("revoke")}>Revoke credentials</Button>
        <Button type="button" variant="outline"
          disabled={actionBusy||!online} onClick={()=>setRefresh(x=>x+1)}>Refresh</Button>
      </div>
      <p id="sms-save-readiness" role="status" className="tos-callout">{saveBlock??"Ready to save your encrypted credentials."}</p>
      {message?<p className="tos-callout" role="status">{message}</p>:null}
      {provider==="HUBTEL_SMS"&&current?.status==="SAVED_UNVERIFIED"?
        <div style={{border:"1px solid var(--tos-color-border,#cbd5e1)",
          borderRadius:10,padding:14,display:"grid",gap:10,minWidth:0}}>
          <strong>Verify Hubtel SMS by sending one test</strong>
          <p style={{margin:0}}>Enter a mobile number you control.
            This sends one real SMS using the saved Hubtel credentials,
            and Hubtel may charge your SMS account. It does not enable
            customer notifications or bulk messaging.</p>
          <label htmlFor="hubtel-sms-test-number">Your Ghana test mobile number</label>
          <input className="tos-input" id="hubtel-sms-test-number"
            type="tel" inputMode="tel" autoComplete="off"
            placeholder="024XXXXXXX or +23324XXXXXXX"
            value={testNumber} onChange={e=>{setTestNumber(e.target.value);
              setTestRequestId(null);}}
            disabled={!online||testBusy||busy} maxLength={20}/>
          <label style={{display:"flex",gap:9,alignItems:"start"}}>
            <input type="checkbox" checked={confirmNumber}
              onChange={e=>setConfirmNumber(e.target.checked)}
              disabled={!online||testBusy||busy}/>
            <span>I own or control this number and authorize one SMS test.</span>
          </label>
          <label htmlFor="hubtel-sms-test-password">Current TradeOS password (authorize this SMS test)</label>
          <input className="tos-input" id="hubtel-sms-test-password" type="password" autoComplete="current-password" maxLength={200} value={testPassword} disabled={!online||actionBusy} onChange={e=>setTestPassword(e.target.value)}/>
          <small>One attempt per ten minutes; uncertain provider outcomes must be reviewed, not retried. You do not need to enter your saved SMS API secret again.</small>
          <p id="sms-test-readiness" role="status">{testBlock??"Ready to send one test SMS."}</p>
          <div><Button type="button" variant="outline" loading={testBusy}
            disabled={Boolean(testBlock)} aria-describedby="sms-test-readiness"
            onClick={()=>void sendOneHubtelSmsTest()}>
            Send one Hubtel SMS test</Button></div>
          {testResult?<p className="tos-callout" role="status">{testResult}</p>:null}
        </div>:null}
      <p className="tos-callout">{data.notice} Saving never sends an SMS.
        Only the separate confirmed one-message Hubtel test can send a message;
        automated messaging requires its own authorization and delivery controls.</p>
    </div>:null}
  </section>;
}
