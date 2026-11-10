const { chromium } = require('../../frontend/node_modules/playwright-core');
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const portable = path.resolve(process.argv[2]);
const out = __dirname;
const wait = ms => new Promise(r => setTimeout(r, ms));
const evidence = { passed: false, portable, pages: [] };
(async () => {
  for (const port of [8000, 9337]) {
    try { await fetch(`http://127.0.0.1:${port}/`, {signal:AbortSignal.timeout(1500)}); throw Error(`Port ${port} occupied`); }
    catch (error) { if (String(error).includes('occupied')) throw error; }
  }
  const env = {...process.env};
  for (const key of ['NODE_ENV','NODE_OPTIONS','ELECTRON_RUN_AS_NODE','CONFIG_PATH','DB_PATH','PYTHONPATH']) delete env[key];
  const app = spawn(path.join(portable, 'TOV1050 Analyzer.exe'), ['--remote-debugging-port=9337', `--user-data-dir=${path.join(out,'portable-user-data')}`], {cwd:portable,env,windowsHide:true,stdio:['ignore','pipe','pipe']});
  let log=''; app.stdout.on('data',d=>log+=d); app.stderr.on('data',d=>log+=d);
  let browser;
  try {
    const start=Date.now();
    while (Date.now()-start<180000) {
      try { const r=await fetch('http://127.0.0.1:8000/api/health',{signal:AbortSignal.timeout(2000)}); if(r.ok) {evidence.health=await r.json();break;} } catch {}
      if(app.exitCode!==null) throw Error('Portable exited '+app.exitCode);
      await wait(1000);
    }
    if(!evidence.health) throw Error('Health timeout');
    evidence.startupSeconds=(Date.now()-start)/1000;
    const diag=await fetch('http://127.0.0.1:8000/api/diagnostics'); evidence.diagnostics=await diag.json();
    if(path.resolve(evidence.diagnostics.database_path)!==path.join(portable,'data/analysis.db')) throw Error('Wrong portable DB');
    if(path.resolve(evidence.diagnostics.config_directory)!==path.join(portable,'resources/config')) throw Error('Wrong portable config');
    const target=(await (await fetch('http://127.0.0.1:9337/json')).json()).find(p=>p.url.startsWith('file:'));
    if(!target) throw Error('Missing packaged renderer');
    const socket=new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve,reject)=>{socket.onopen=resolve;socket.onerror=reject;});
    let id=0;const pending=new Map();
    socket.onmessage=event=>{const m=JSON.parse(event.data);const p=pending.get(m.id);if(p){pending.delete(m.id);m.error?p.reject(Error(JSON.stringify(m.error))):p.resolve(m.result);}};
    const cdp=(method,params={})=>new Promise((resolve,reject)=>{const n=++id;pending.set(n,{resolve,reject});socket.send(JSON.stringify({id:n,method,params}));});
    const evaluate=async expression=>{const r=await cdp('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(JSON.stringify(r.exceptionDetails));return r.result.value;};
    const click=async name=>{if(!await evaluate(`(()=>{const b=[...document.querySelectorAll('button,[role="tab"],[role="option"]')].find(x=>x.textContent.trim()===${JSON.stringify(name)}||x.getAttribute('aria-label')===${JSON.stringify(name)});if(!b)return false;b.click();return true;})()`))throw Error('Missing '+name);await wait(500);};
    const label=async name=>evaluate(`(()=>{const l=[...document.querySelectorAll('label')].find(x=>x.textContent.trim()===${JSON.stringify(name)});const e=l&&(document.getElementById(l.htmlFor)||document.querySelector('[aria-labelledby="'+l.id+'"]')||l.parentElement.querySelector('[role=combobox]'));if(e){const c=e.matches('[role=combobox]')?e:e.parentElement.querySelector('[role=combobox]');if(c){c.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0}));}else e.click();return true;}return false;})()`);
    const errors=[];
    const page={getByRole:(role,o)=>({click:()=>click(o.name),isEnabled:()=>evaluate(`[...document.querySelectorAll('button')].some(x=>x.textContent.trim()===${JSON.stringify(o.name)}&&!x.disabled)`)}),getByLabel:(name)=>({click:async()=>{if(!await label(name))throw Error('Missing label '+name);await wait(500);},inputValue:()=>evaluate(`(()=>{const l=[...document.querySelectorAll('label')].find(x=>x.textContent.trim()===${JSON.stringify(name)});return document.getElementById(l.htmlFor).value;})()`),setInputFiles:async file=>{const {root}=await cdp('DOM.getDocument');const {nodeId}=await cdp('DOM.querySelector',{nodeId:root.nodeId,selector:'input[type=file]'});await cdp('DOM.setFileInputFiles',{nodeId,files:[file]});}}),locator:()=>({innerText:()=>evaluate('document.body.innerText')}),screenshot:async o=>fs.writeFileSync(o.path,Buffer.from((await cdp('Page.captureScreenshot',{format:'png'})).data,'base64'))};
    browser={close:async()=>socket.close()};
    await page.getByRole('button',{name:'Wear Calculator',exact:true}).click();
    for(const feature of ['Analysis','Wire Wear Records','Dashboard','Projection','Remaining Life']) {
      await page.getByRole('tab',{name:feature,exact:true}).click();await wait(600);
      const body=await page.locator('body').innerText();
      if(body.includes('資料來源')||body.includes('依 Exception Report 每里程中位數計算 TL 平均。')) throw Error('Old source UI');
      evidence.pages.push(feature);
    }
    await page.getByRole('tab',{name:'Analysis',exact:true}).click();
    const date=page.getByLabel('Cycle date (optional)',{exact:true});
    if(await date.inputValue()!=='') throw Error('Optional date not blank');
    await page.getByLabel('Exception Report',{exact:true}).setInputFiles(path.resolve('02 Output Document/TWL/20260907_TWL_UT_MAINLINE_CEN_TSW_Exception_Report.xlsx'));
    await page.getByLabel('Line group',{exact:true}).click();await page.getByRole('option',{name:'TWL',exact:true}).click();
    if(!await page.getByRole('button',{name:'Process files',exact:true}).isEnabled()) throw Error('Single report blank-date disabled');
    evidence.singleReportBlankDateEnabled=true;
    await page.screenshot({path:path.join(out,'portable-analysis.png'),fullPage:true});
    const schema=await (await fetch('http://127.0.0.1:8000/openapi.json')).json();
    for(const route of ['/api/calculation/wear/jobs','/api/calculation/wear-records/workbench','/api/calculation/wear-records/dashboard']) if(!schema.paths[route]) throw Error('Missing '+route);
    evidence.apiRoutes=true;evidence.pageErrors=errors;if(errors.length) throw Error(errors.join(';'));
    evidence.passed=true;
  } finally {
    if(browser) await browser.close();
    if(app.pid&&app.exitCode===null) try {execFileSync('taskkill',['/PID',String(app.pid),'/T','/F'],{windowsHide:true});}catch{}
    fs.writeFileSync(path.join(out,'portable-smoke.log'),log);
    fs.writeFileSync(path.join(out,'portable-smoke.json'),JSON.stringify(evidence,null,2));
  }
  console.log(JSON.stringify(evidence));
})().catch(e=>{console.error(e);process.exitCode=1;});
