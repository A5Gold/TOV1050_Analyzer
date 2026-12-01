import fs from "node:fs/promises";
import path from "node:path";
import {findPackageJSON} from "node:module";
import {FileBlob, SpreadsheetFile} from "@oai/artifact-tool";
const out = path.resolve("outputs/metadata-review-2026-12-01/dav55-tl-bk");
const prepare = process.argv.includes("--before");
const layouts = prepare ? ["LAR_AEL","LAR_TCL","ISL"].map(name => ({
  input: path.resolve("config", name + " metadata.xlsx"), name,
  views: [{sheet: name + " UT", range:"C1:K6"},{sheet:"TL Boundaries",range:"A1:F6"}],
})) : JSON.parse(await fs.readFile(path.join(out,"layouts.json"),"utf8"));
for (const item of layouts) {
   const wb = await SpreadsheetFile.importXlsx(await FileBlob.load(item.input));
   if (!prepare) {
     for (const {sheet,row,col,values} of item.updates) {
       const worksheet = wb.worksheets.getItem(sheet);
       const range = worksheet.getRangeByIndexes(row-1,col-1,values.length,values[0].length);
       range.values=values;
     }
     wb.recalculate();
     await (await SpreadsheetFile.exportXlsx(wb)).save(path.join(out,path.basename(item.input)));
   }
   for (const [i,{sheet,range}] of item.views.entries()) {
     const png = await wb.render({sheetName:sheet, range, format:"png"});
     await fs.writeFile(path.join(out, `${item.name}.${prepare?"before":"after"}.${i}.png`),new Uint8Array(await png.arrayBuffer()));
   }
}
