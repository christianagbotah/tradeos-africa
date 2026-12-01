import {describe,expect,it} from "vitest";
import {desktopStockState,lastKnownSellableStock,recordedStockValueMinor,totalRecordedStockValueMinor} from "./stock-evidence.js";
import type {DesktopInventoryItem} from "./desktop-api-client.js";
const row:DesktopInventoryItem={id:"item",sku:null,name:"Item",stockUnitCode:"piece",available:10,quarantine:0,damaged:0,waste:0,inventoryValueMinor:6500,averageStockUnitCostMinor:1000,latestStockUnitCostMinor:1000};
describe("Desktop stock evidence",()=>{
 it("separates physical quantity, sellable stock, and unknown reservation evidence",()=>{
  expect(lastKnownSellableStock(row,"piece")).toBe(10);
  expect(lastKnownSellableStock({...row,reservedForPickup:10,sellableAvailable:0},"piece")).toBe(0);
  expect(lastKnownSellableStock({...row,reservedForPickup:3,sellableAvailable:7},"piece")).toBe(7);
  expect(lastKnownSellableStock({...row,reservedForPickup:3},"piece")).toBeNull();
  expect(lastKnownSellableStock({...row,reservedForPickup:3,sellableAvailable:10},"piece")).toBeNull();
  expect(lastKnownSellableStock(row,"box")).toBeNull();
  expect(lastKnownSellableStock(undefined,"piece")).toBeNull();
  expect(desktopStockState(null,null)).toBe("UNKNOWN");
  expect(desktopStockState(0,null)).toBe("OUT");
  expect(desktopStockState(1,null)).toBe("AVAILABLE");
  expect(desktopStockState(1,2)).toBe("LOW");
 });
 it("uses recorded valuation without reconstructing from latest price",()=>{
  expect(recordedStockValueMinor(row.inventoryValueMinor)).toBe(6500);
  expect(totalRecordedStockValueMinor([6500,1000])).toBe(7500);
  expect(totalRecordedStockValueMinor([6500,null])).toBeNull();
  expect(totalRecordedStockValueMinor([Number.MAX_SAFE_INTEGER,1])).toBeNull();
  for(const value of [NaN,-1,2.5,undefined])expect(recordedStockValueMinor(value)).toBeNull();
 });
});
