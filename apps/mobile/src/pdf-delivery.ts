export type PdfPaper="A5"|"80mm"|"58mm";
export const pdfPapers=["A5","80mm","58mm"] as const;
export function pdfFileName(kind:"receipt"|"document",id:string,paper:PdfPaper){
 if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)||!pdfPapers.includes(paper))throw new Error("Invalid document reference.");
 return "TradeOS-"+(kind==="receipt"?"Receipt":"Document")+"-"+id.slice(0,8)+"-"+paper+".pdf";
}
export function receiptAvailable(sale:{status:string;completedAt:string|null;lines:unknown[];payments:{status:string}[]}){
 return ["COMPLETED","PARTIALLY_REFUNDED","REFUNDED"].includes(sale.status)&&!!sale.completedAt&&sale.lines.length>0&&!sale.payments.some(p=>p.status==="PENDING");
}

export const MAX_PDF_BYTES=6_000_000;
export function validPdfScope(kind:unknown,businessId:unknown,branchId:unknown,id:unknown,paper:unknown):boolean{
 const uuid=(v:unknown)=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
 return (kind==="receipt"||kind==="document")&&uuid(businessId)&&uuid(branchId)&&uuid(id)&&pdfPapers.some(p=>p===paper);
}
/** Native fetch implementations may expose a stream or only arrayBuffer.
 * Bound streamed content while reading; validate buffered bytes before delivery. */
export async function readVerifiedPdfBytes(response:Response):Promise<Uint8Array>{
 if(!response.ok||response.redirected)throw Error("The server could not release a verified PDF.");
 if(response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase()!=="application/pdf")throw Error("The response is not a PDF.");
 const advertised=response.headers.get("content-length");
 if(advertised!==null&&(!/^\d+$/.test(advertised)||!Number.isSafeInteger(Number(advertised))||Number(advertised)>MAX_PDF_BYTES))throw Error("PDF exceeds the supported size or has invalid length.");
 let bytes:Uint8Array;
 if(response.body&&typeof response.body.getReader==="function"){
  const reader=response.body.getReader(),chunks:Uint8Array[]=[];let size=0;
  try{
   while(true){
    const next=await reader.read();if(next.done)break;
    size+=next.value.byteLength;
    if(size>MAX_PDF_BYTES){await reader.cancel();throw Error("PDF exceeds the supported size.");}
    chunks.push(next.value);
   }
  }finally{reader.releaseLock();}
  bytes=new Uint8Array(size);let offset=0;
  for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
 }else{
  bytes=new Uint8Array(await response.arrayBuffer());
 }
 if(bytes.length<100||bytes.length>MAX_PDF_BYTES||String.fromCharCode(...bytes.slice(0,5))!=="%PDF-")throw Error("Invalid PDF response.");
 return bytes;
}
