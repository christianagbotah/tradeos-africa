import type {Metadata} from "next";
import ReturnPanel from "./return-panel";
export const metadata:Metadata={
 title:"Payment status | TradeOS Africa",
 robots:{index:false,follow:false},
 referrer:"no-referrer",
};
export default function GatewayLiveReturnPage(){return <ReturnPanel/>;}
