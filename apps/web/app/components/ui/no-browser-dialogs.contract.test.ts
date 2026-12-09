import {describe,it,expect} from "vitest";
import {readdirSync,readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {join} from "node:path";
const root=fileURLToPath(new URL("../../../../../",import.meta.url));
function files(dir:string):string[]{return readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?files(join(dir,e.name)):[join(dir,e.name)]);}
describe("application-wide branded dialogs",()=>{
 it("disallows browser-native alert, confirm and prompt calls in merchant, admin and desktop source",()=>{
  const roots=["apps/web/app","apps/web/lib","apps/system-admin/app","apps/desktop/src"];
  const violations:string[]=[];
  for(const dir of roots)for(const file of files(join(root,dir)).filter(p=>/\.(tsx?|jsx?)$/.test(p)&&!/\.(test|spec|config)\./.test(p))){
   const source=readFileSync(file,"utf8");
   if(/\b(?:window|globalThis|self|document\.defaultView)\s*(?:\.\s*(?:confirm|alert|prompt)\b|\[\s*["'](?:confirm|alert|prompt)["']\s*\])/.test(source))violations.push(file);
   if(/(?<![\w.])(?:alert|prompt)\s*\(/.test(source))violations.push(file);
   if(/(?<![\w.])confirm\s*\(/.test(source)&&!/\bfunction\s+confirm\s*\(/.test(source))violations.push(file);
  }
  expect(violations).toEqual([]);
 });
 it("uses the styled top-layer dialog and cancel-first focus on web, admin and desktop",()=>{
  for(const file of ["apps/web/app/components/ui/action-dialog.ts","apps/system-admin/app/components/action-dialog.ts","apps/desktop/src/components/action-dialog.ts"]){
   const source=readFileSync(join(root,file),"utf8");
   expect(source).toContain("dialog.showModal()");
   expect(source).toContain("(input??cancel).focus()");
   expect(source).toContain('dialog.addEventListener("cancel"');
  }
 });
});
