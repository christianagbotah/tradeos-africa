import { chromium } from "playwright";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
const web="http://localhost:3000",password=process.env.TRADEOS_DEMO_PASSWORD;
const output=process.env.TRADEOS_DEMO_BROWSER_OUTPUT;
if(process.env.GITHUB_ACTIONS!=="true"||process.env.RUNNER_ENVIRONMENT!=="github-hosted"||!password||!output)throw Error("Run this only in isolated GitHub-hosted demo QA.");
await mkdir(output,{recursive:true});
const browser=await chromium.launch();
try{
 for(const width of [390,1280]){
  const ctx=await browser.newContext({viewport:{width,height:900},geolocation:{latitude:5.668,longitude:-0.17},permissions:["geolocation"]});
  const page=await ctx.newPage();
  try{
   await page.goto(web+"/near-me",{waitUntil:"domcontentloaded"});
   const food=page.getByRole("article").filter({hasText:"Demo Adom Waakye"});
   await food.getByRole("button",{name:"View storefront",exact:true}).click({timeout:30000});
   const panel=page.getByRole("region",{name:"Pickup requests"});
   await panel.getByRole("button",{name:"Add Waakye regular",exact:true}).waitFor({timeout:20000});
   if(await panel.getByRole("button",{name:"Add Waakye regular",exact:true}).isDisabled())throw Error("Verified recipe not orderable");
   await panel.getByRole("button",{name:"Add Waakye regular",exact:true}).click();
   await panel.getByLabel("Quantity for Waakye regular").fill("2");
   await panel.getByText("Listed subtotal: ₵20.00",{exact:true}).waitFor();
   await panel.getByLabel("Email or phone",{exact:true}).fill("buyer.ama@marketplace-demo.test");
   await panel.getByLabel("Password",{exact:true}).fill(password);
   await panel.getByRole("button",{name:"Sign in",exact:true}).click();
   await panel.getByText("Demo Ama Mensah",{exact:true}).waitFor({timeout:20000});
   await panel.getByRole("article").filter({hasText:"Awaiting merchant"}).getByText("Waakye regular × 2",{exact:true}).waitFor({timeout:20000});
   if(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2))throw Error("Horizontal overflow in demo storefront");
   await page.screenshot({path:join(output,"demo-waakye-"+width+".png"),fullPage:true});
   await panel.getByRole("button",{name:"Clear cart",exact:true}).click();
   await page.getByRole("button",{name:"Back to businesses"}).click();
   const grocery=page.getByRole("article").filter({hasText:"Demo Fresh Basket Groceries"});
   await grocery.getByRole("button",{name:"View storefront",exact:true}).click({timeout:20000});
   const oil=panel.getByRole("button",{name:"Add Cooking oil 1L",exact:true});
   const eggs=panel.getByRole("button",{name:"Add Egg tray",exact:true});
   await oil.waitFor({timeout:20000});
   if(!await oil.isDisabled()||!await eggs.isDisabled())throw Error("Out-of-stock or held egg tray is orderable");
   await page.screenshot({path:join(output,"demo-grocery-"+width+".png"),fullPage:true});
   const quotes=page.getByRole("region",{name:"Delivery quotations",exact:true});
   const locality=width===390?"Demo Madina":"Demo Adenta";
   const rice=quotes.getByLabel("Delivery quantity for Rice 5kg bag",{exact:true});
   await rice.waitFor({timeout:20000});
   if(!await quotes.getByLabel("Delivery quantity for Cooking oil 1L",{exact:true}).isDisabled())throw Error("Sold-out item is available for enquiry");
   await rice.fill("2");
   await quotes.getByLabel("Destination community",{exact:true}).fill(locality);
   const submit=quotes.getByRole("button",{name:"Request delivery quotation",exact:true});
   if(!await submit.isDisabled())throw Error("Quote consent bypass");
   await quotes.getByRole("checkbox").check();
   await submit.click();
   const requested=quotes.getByRole("article").filter({hasText:locality});
   await requested.getByText("Awaiting quotation",{exact:true}).waitFor({timeout:20000});
   await requested.getByText("Listed subtotal: ₵144.00",{exact:true}).waitFor();
   const merchantCtx=await browser.newContext({viewport:{width,height:900}});
   try{
    const merchant=await merchantCtx.newPage();
    await merchant.goto(web+"/",{waitUntil:"domcontentloaded"});
    await merchant.locator(".tos-input").first().fill("vendor.groceries@marketplace-demo.test",{timeout:30000});
    await merchant.locator('input[type="password"]').fill(password);
    await merchant.locator('button[type="submit"]').click();
    await merchant.waitForURL("**/dashboard",{timeout:30000});
    await merchant.goto(web+"/marketplace/delivery-quotes",{waitUntil:"domcontentloaded"});
    const card=merchant.getByRole("article").filter({has:merchant.getByRole("heading",{name:locality,exact:true})});
    await card.getByRole("button",{name:"Prepare estimate",exact:true}).click({timeout:30000});
    const editor=merchant.getByRole("region",{name:"Confirm delivery quotation"});
    await editor.getByLabel("Estimated delivery fee",{exact:true}).fill("12.50");
    await editor.getByText("Estimated subtotal with delivery: ₵156.50",{exact:true}).waitFor();
    await editor.getByRole("button",{name:"Send estimate",exact:true}).click();
    await card.getByText("Estimate sent",{exact:true}).waitFor({timeout:20000});
    if(await merchant.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2))throw Error("Merchant quotation overflow");
    await merchant.screenshot({path:join(output,"demo-merchant-quote-"+width+".png"),fullPage:true});
   }finally{await merchantCtx.close();}
   await quotes.getByRole("button",{name:"Refresh quotations",exact:true}).click();
   await requested.getByText("Estimate received",{exact:true}).waitFor({timeout:20000});
   await requested.getByText("Estimated subtotal with delivery: ₵156.50",{exact:true}).waitFor();
   if(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2))throw Error("Customer quotation overflow");
   await page.screenshot({path:join(output,"demo-customer-quote-"+width+".png"),fullPage:true});
   const orderPanel=page.getByRole("region",{name:"Delivery order requests",exact:true});
   const candidate=orderPanel.getByRole("article").filter({hasText:locality});
   await candidate.getByRole("button",{name:"Review estimate and request hold",exact:true}).click({timeout:20000});
   const confirmOrder=orderPanel.getByRole("region",{name:"Confirm estimate acceptance",exact:true});
   const accept=confirmOrder.getByRole("button",{name:"Accept estimate and request stock hold",exact:true});
   if(!await accept.isDisabled())throw Error("Delivery estimate acceptance bypasses consent");
   await confirmOrder.getByRole("checkbox").check();
   await accept.click();
   const orderCard=orderPanel.getByRole("article").filter({hasText:locality});
   await orderCard.getByText("Awaiting merchant review",{exact:true}).waitFor({timeout:20000});
   await orderCard.getByText(/Stock held until/).waitFor();
   await orderCard.getByText("Accepted estimate: ₵156.50",{exact:true}).waitFor();
   await requested.getByText(/Delivery order request created/).waitFor();
   if(await requested.getByRole("button",{name:"Cancel quotation",exact:true}).count())throw Error("Consumed quote can still be cancelled from UI");
   await page.screenshot({path:join(output,"demo-customer-order-"+width+".png"),fullPage:true});
   if(width===390){
    await orderCard.getByRole("button",{name:"Cancel delivery request",exact:true}).click();
    await orderPanel.getByRole("region",{name:"Confirm delivery cancellation",exact:true}).getByRole("button",{name:"Confirm cancellation",exact:true}).click();
    await orderCard.getByText("Cancelled",{exact:true}).waitFor({timeout:20000});
   }else{
    const orderMerchantCtx=await browser.newContext({viewport:{width,height:900}});
    try{
     const merchant=await orderMerchantCtx.newPage();
     await merchant.goto(web+"/",{waitUntil:"domcontentloaded"});
     await merchant.locator(".tos-input").first().fill("vendor.groceries@marketplace-demo.test",{timeout:30000});
     await merchant.locator('input[type="password"]').fill(password);
     await merchant.locator('button[type="submit"]').click();
     await merchant.waitForURL("**/dashboard",{timeout:30000});
     await merchant.goto(web+"/marketplace/delivery-orders",{waitUntil:"domcontentloaded"});
     const card=merchant.getByRole("article").filter({has:merchant.getByRole("heading",{name:locality,exact:true})});
     await card.getByRole("button",{name:"Decline delivery request",exact:true}).click({timeout:30000});
     await merchant.getByRole("region",{name:"Confirm delivery decline"}).getByRole("button",{name:"Confirm decline",exact:true}).click();
     await card.getByText("Declined",{exact:true}).waitFor({timeout:20000});
     await merchant.screenshot({path:join(output,"demo-merchant-order-"+width+".png"),fullPage:true});
    }finally{await orderMerchantCtx.close();}
    await orderPanel.getByRole("button",{name:"Refresh delivery orders",exact:true}).click();
    await orderCard.getByText("Declined",{exact:true}).waitFor({timeout:20000});
   }
   await orderCard.getByText("No active stock hold.",{exact:true}).waitFor();
   if(width===390){
    await rice.fill("1");
    await quotes.getByLabel("Destination community",{exact:true}).fill("Demo Recovery");
    await quotes.getByRole("checkbox").check();
    let completeInterruption;
    const interrupted=new Promise(resolve=>{completeInterruption=resolve;});
    await page.route("**/v1/marketplace/delivery-quotes",async route=>{
     if(route.request().method()!=="POST"){await route.continue();return;}
     try{const res=await route.fetch();if(!res.ok())throw Error("Recovery fixture submission failed: "+res.status());await route.abort("failed");completeInterruption(null);}catch(e){completeInterruption(e);}
    });
    await submit.click();
    const interruptionError=await Promise.race([interrupted,new Promise(resolve=>setTimeout(()=>resolve(new Error("Timed out simulating lost response")),20000))]);
    if(interruptionError)throw interruptionError;
    await quotes.getByRole("alert").waitFor({timeout:20000});
    await quotes.getByRole("button",{name:"Check original quotation",exact:true}).waitFor({timeout:20000});
    const journal=await page.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith("tradeos.delivery-quote-recovery.v1.")).map(k=>JSON.parse(localStorage.getItem(k))));
    if(journal.length!==1||Object.keys(journal[0]).sort().join(",")!=="clientRequestId,createdAt,storefrontId,version")throw Error("Unexpected recovery journal fields");
    await page.unrouteAll({behavior:"wait"});
    await page.reload({waitUntil:"domcontentloaded"});
    await panel.getByLabel("Email or phone",{exact:true}).fill("buyer.ama@marketplace-demo.test",{timeout:30000});
    await panel.getByLabel("Password",{exact:true}).fill(password);
    await panel.getByRole("button",{name:"Sign in",exact:true}).click();
    await quotes.getByRole("button",{name:"Check original quotation",exact:true}).click({timeout:20000});
    await quotes.getByText("Original quotation recovered. No new request was sent.",{exact:true}).waitFor({timeout:20000});
    await quotes.getByRole("article").filter({hasText:"Demo Recovery"}).getByText("Awaiting quotation",{exact:true}).waitFor();
    if(await page.evaluate(()=>Object.keys(localStorage).some(k=>k.startsWith("tradeos.delivery-quote-recovery.v1."))))throw Error("Recovery reference not cleared after verified lookup");
   }
   await panel.getByRole("button",{name:"Sign out / sign in again",exact:true}).click();
   await panel.getByRole("heading",{name:"Customer sign in",exact:true}).waitFor({timeout:20000});
   if(await quotes.getByRole("article").count())throw Error("Quotation history leaked after sign-out");
  }finally{await ctx.close();}
 }
 for(const [email,heading] of [["courier.owner@marketplace-demo.test","Delivery personnel"],["rider.kofi@marketplace-demo.test","My delivery availability"]]){
  const ctx=await browser.newContext({viewport:{width:390,height:900}});
  const page=await ctx.newPage();
  try{
   await page.goto(web+"/",{waitUntil:"domcontentloaded"});
   await page.locator(".tos-input").first().fill(email,{timeout:30000});
   await page.locator('input[type="password"]').fill(password);
   await page.locator('button[type="submit"]').click();
   await page.waitForURL("**/dashboard",{timeout:30000});
   await page.goto(web+"/marketplace/delivery",{waitUntil:"domcontentloaded"});
   await page.getByRole("heading",{name:heading,exact:true}).waitFor({timeout:30000});
   if(email.startsWith("courier")){
    const kofi=page.getByRole("article").filter({has:page.getByRole("button",{name:"Edit Demo Kofi Rider",exact:true})});
    await kofi.getByText("Demo Kofi Rider",{exact:true}).waitFor({timeout:20000});
    const yeboah=page.getByRole("article").filter({has:page.getByRole("button",{name:"Edit Demo Yeboah Tricycle",exact:true})});
    await yeboah.getByText("Demo Yeboah Tricycle",{exact:true}).waitFor({timeout:20000});
    await kofi.getByRole("button",{name:"Edit Demo Kofi Rider",exact:true}).click();
    await page.getByLabel("Service area",{exact:true}).fill("Madina QA");
    await page.getByRole("button",{name:"Save rider",exact:true}).click();
    await page.getByRole("status").filter({hasText:"Rider profile saved."}).waitFor({timeout:20000});
    await kofi.getByText(/Madina QA/).waitFor({timeout:20000});
    await kofi.getByText("Off duty",{exact:true}).waitFor({timeout:20000});
    await page.getByRole("button",{name:"Refresh roster",exact:true}).click();
    await kofi.getByText(/Madina QA/).waitFor({timeout:20000});
   }else{
    await page.getByRole("heading",{name:"Demo Kofi Rider",exact:true}).waitFor({timeout:20000});
    await page.getByRole("button",{name:"Off duty",exact:true}).click();
    await page.getByRole("status").filter({hasText:"Duty status saved."}).waitFor({timeout:20000});
    await page.getByRole("button",{name:"Available",exact:true}).click();
    await page.getByRole("status").filter({hasText:"Duty status saved."}).waitFor({timeout:20000});
   }
   if(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2))throw Error("Delivery personnel horizontal overflow");
   await page.screenshot({path:join(output,email.startsWith("courier")?"demo-delivery-owner.png":"demo-delivery-rider.png"),fullPage:true});
  }finally{await ctx.close();}
 }
 console.log("DEMO_BROWSER_PASSED: actual seeded recipe menu, buyer history and held/sold-out goods at 390 and 1280 pixels.");
}finally{await browser.close();}
