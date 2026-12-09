import {describe,expect,it} from "vitest";
import {readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
const checkout=readFileSync(fileURLToPath(
  new URL("./checkout-sheet.tsx",import.meta.url)),"utf8");
describe("POS cash / electronic checkout",()=>{
  it("separates primary tenders and pay-later customer credit",()=>{
    expect(checkout).toContain('tos-pay-card__label">Cash');
    expect(checkout).toContain('tos-pay-card__label">Electronic');
    expect(checkout).toContain('tos-pay-card__label">MoMo');
    expect(checkout).toContain('tos-pay-card__label">Pay later</span>');
    expect(checkout).toContain('tos-pay-cards--primary');
    expect(checkout).not.toContain('Count physical cash');
    expect(checkout).not.toContain('Not a cash or electronic receipt');
    expect(checkout).not.toContain('value: "OTHER", label: "Other"');
    expect(checkout).not.toContain('value: "BANK", label: "Bank transfer"');
  });
  it("keeps only Cash, MoMo and Electronic in the primary payment group",()=>{
    const primary=checkout.split('tos-pay-cards--primary" role="group"')[1]!.split('</div>')[0]!;
    expect([...primary.matchAll(/tos-pay-card__label">(.*?)<\/span>/g)].map(x=>x[1])).toEqual(["Cash","MoMo","Electronic"]);
    const voice=readFileSync(fileURLToPath(new URL("./voice-sale-assistant.tsx",import.meta.url)),"utf8");
    expect(voice).not.toContain('<option value="BANK">');
    expect(voice).toContain('<option value="CARD">Electronic</option>');
    expect(checkout).toContain('const needsTenderReview=voiceMethod==="BANK"');
    expect(checkout).toContain('const canCharge = !tenderReviewRequired&&');
    expect(checkout).toContain('setHubtelSelected(voiceMethod==="CARD")');
    expect(checkout).toContain('setTenderReviewRequired(false)');
  });
  it("uses the merchant's selected provider for the electronic display",()=>{
    expect(checkout).toContain('setPreferredGateway(data.preferredProvider??"HUBTEL")');
    expect(checkout).toContain("gatewayName");
    expect(checkout).toContain("Settings → Payment providers");
    expect(checkout).toContain("!hubtelAvailable");
  });
  it("does not label queued or unconfirmed sale results as completed",()=>{
    expect(checkout).toContain('result?.status==="completed"?"Sale complete":result?"Sale queued"');
    expect(checkout).toContain('if (resultData?.status !== "COMPLETED" || !resultData.saleId)');
    expect(checkout).toContain('Review Sales before charging again.');
    expect(checkout.indexOf('if (resultData?.status !== "COMPLETED" || !resultData.saleId)'))
      .toBeLessThan(checkout.indexOf('status: "completed",'));
  });
  it("clears a submitted basket on every checkout dismissal, but preserves unsubmitted carts",()=>{
    expect(checkout).toContain('if (busy || submittingRef.current) return;');
    expect(checkout).toContain('if (result) onComplete();');
    expect(checkout).toContain('else onClose();');
    expect(checkout).toContain('tos-sheet-scrim" onClick={closeCheckout}');
    expect(checkout).toContain('onClick={closeCheckout} disabled={busy} aria-label="Close checkout"');
    expect(checkout).toContain('onClick={closeCheckout} disabled={busy}>Cancel');
  });
  it("separates direct wallet receipt from pending hosted MoMo and card",()=>{
    expect(checkout).toContain('onClick={()=>chooseTender("MOMO")}');
    expect(checkout).toContain('onClick={()=>chooseTender("CARD",true)}');
    expect(checkout).toContain('onClick={()=>chooseTender("MOMO",true)}');
    expect(checkout).toContain("momoReceiptKey===reviewedMomoKey");
    expect(checkout).toContain("(!directMomo||momoConfirmed)");
    expect(checkout).toContain('setHubtelSelected(electronic&&(next==="MOMO"||next==="CARD"))');
    expect(checkout).toContain('(!hubtelSelected||(online&&hubtelAvailable))');
    expect(checkout).toContain('(payload as Record<string,unknown>).paymentProvider="HUBTEL"');
    expect(checkout).toContain('resultData?.status!=="AWAITING_PAYMENT"');
    expect(checkout).toContain('target.hostname!=="pay.hubtel.com"');
    expect(checkout).toContain('independent Hubtel');
    expect(checkout).toContain('Card details and bank approval must be handled only');
  });
});
