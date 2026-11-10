// UI fixture only. Engineering evidence is recorded separately by real raw API tests.
const { chromium } = require('../../frontend/node_modules/@playwright/test');
const fs = require('fs');
const path = require('path');
(async () => {
  const browser = await chromium.launch({headless:true});
  const page = await browser.newPage({viewport:{width:1366,height:1000}});
  page.setDefaultTimeout(30000);
  console.log('Browser ready');
  const errors = [];
  page.on('pageerror', error => {errors.push(error.message);console.error('PAGE ERROR',error.message);});
  page.on('console', message => {if(message.type()==='error')console.error('CONSOLE',message.text());});
  const record = {line:'TWL',branch:'Mainline',direction:'UP',track:'UT',tension_length:'1',from_m:100,to_m:200,sample_count:838839,avg_wear_min:12.67,sd:0.18,wear_percentage:1.54};
  const source = {filename:'20260907_TWL_UT.csv',sha256:'fixture',audit:{input_rows:838859,accepted_rows:838839,invalid_wear_rows:0,unmapped_rows:20,overlap_rows:16940},provenance:{}};
  const coverage = [{line:'TWL',branch:'Mainline',track:'',expected_tasks:['U1','D1'],observed_tasks:['U1'],missing_tasks:['D1'],complete:false}];
  const preview = {records:[record],sources:[source],coverage,preview_digest:'fixture',data_version:0,can_save:true,statistics_mode:'full_raw'};
  let saved = false;
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    let body = {};
    if(url.pathname.endsWith('/health')) body={status:'ok',version:'2.0.1'};
    else if(url.pathname.endsWith('/tov1050/records')) body={data_version:saved?1:0,cycles:saved?[{...preview,id:1,cycle_date:'2026-09-07'}]:[]};
    else if(url.pathname.endsWith('/tov1050/preview')) body=preview;
    else if(url.pathname.endsWith('/tov1050/save')) {saved=true;body={id:1,data_version:1};}
    await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(body)});
  });
  await page.goto('http://127.0.0.1:5190/',{waitUntil:'domcontentloaded',timeout:120000});
  console.log('Page loaded');
  await page.getByRole('button',{name:'Wear Calculator',exact:true}).click({timeout:120000});
  await page.getByLabel('資料來源',{exact:true}).click();
  await page.getByRole('option',{name:'TOV1050 · 完整 raw CSV',exact:true}).click();
  console.log('Raw panel selected');
  await page.getByLabel('TOV1050 原始 CSV',{exact:true}).setInputFiles({name:'20260907_TWL_UT.csv',mimeType:'text/csv',buffer:Buffer.from('visual fixture')});
  await page.getByLabel('TOV1050 計算日期',{exact:true}).fill('2026-09-07');
  await page.getByRole('button',{name:'預覽 TOV1050 計算',exact:true}).click();
  await page.getByText('完整 raw 預覽：1 個 TL',{exact:true}).waitFor();
  console.log('Preview visible');
  const checks = [];
  for(const width of [1366,600,390]) {
    await page.setViewportSize({width,height:1100});
    checks.push(await page.evaluate(() => ({width:innerWidth,scrollWidth:document.documentElement.scrollWidth,noHorizontalOverflow:document.documentElement.scrollWidth<=innerWidth,hasRaw:document.body.innerText.includes('完整 raw 預覽'),hasMissingTask:document.body.innerText.includes('缺少 D1'),hasUnmapped:document.body.innerText.includes('未命中 TL 20')})));
    await page.screenshot({path:path.join(__dirname,`tov1050-wear-${width}.png`),fullPage:true,timeout:30000});
    console.log('Captured width',width);
  }
  await page.setViewportSize({width:1366,height:1000});
  await page.getByRole('button',{name:'保存 TOV1050 結果',exact:true}).click();
  await page.getByText('已保存 2026-09-07，紀錄 #1。',{exact:true}).waitFor();
  await page.getByText('此紀錄包含部分任務，不能視為整線完整量測。',{exact:true}).waitFor();
  await page.screenshot({path:path.join(__dirname,'tov1050-wear-saved.png'),fullPage:true,timeout:30000});
  fs.writeFileSync(path.join(__dirname,'tov1050-visual.json'),JSON.stringify({mode:'UI fixtures; engineering verified independently',checks,pageErrors:errors,savedHistoryVisible:true},null,2));
  await browser.close();
  if(errors.length || checks.some(c=>!c.noHorizontalOverflow)) process.exitCode=1;
})().catch(error=>{console.error(error);process.exit(1);});
