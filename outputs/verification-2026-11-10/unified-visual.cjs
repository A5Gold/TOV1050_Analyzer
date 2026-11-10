// UI checks replay the actual verified TWL preview; records/analytics use the real isolated backend.
const { chromium } = require('../../frontend/node_modules/@playwright/test');
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '../..');
const source = path.join(root, '02 Output Document/TWL/20260907_TWL_UT_MAINLINE_CEN_TSW_Exception_Report.xlsx');
const evidence = { checks: [], pageErrors: [], badResponses: [], engineering: 'Real HTTP/oracle evidence in unified-http-tov1050.json', passed: false };
const resultsMode = process.argv.includes('--results');
(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1366, height: 1100 } });
  page.setDefaultTimeout(45000);
  page.on('pageerror', error => evidence.pageErrors.push(error.message));
  page.on('response', response => { if (response.url().includes('/api/') && response.status() >= 400) evidence.badResponses.push({url: response.url(), status: response.status()}); });
  let preview;
  if (resultsMode) {
    const actual = JSON.parse(fs.readFileSync(path.join(__dirname, 'unified-http-tov1050.json'), 'utf8'));
    preview = actual.steps.find(step => step.operation === 'preview' && step.line === 'TWL').result;
    await page.route('**/api/calculation/wear/jobs', route => route.fulfill({ status: 202, contentType: 'application/json', body: JSON.stringify({ job_id: 'ui-replay', status: 'ready', kind: 'wear_preview', stage: 'ready' }) }));
    await page.route('**/api/calculation/wear/jobs/ui-replay/result?*', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(preview) }));
  }
  try {
    await page.goto('http://127.0.0.1:5192/', { waitUntil: 'domcontentloaded', timeout: 180000 });
    await page.getByRole('button', { name: 'Wear Calculator', exact: true }).click({ timeout: 180000 });
    await page.getByLabel('Exception Report', { exact: true }).setInputFiles(source);
    await page.getByLabel('Line group', { exact: true }).click();
    await page.getByRole('option', { name: 'TWL', exact: true }).click();
    if (await page.getByLabel('Cycle date (optional)', { exact: true }).inputValue() !== '') throw Error('Date must initially be blank');
    if (!(await page.getByRole('button', { name: 'Process files', exact: true }).isEnabled())) throw Error('Single TWL with blank optional date must be enabled');
    evidence.singleTwlBlankDateEnabled = true;
    if (resultsMode) {
      await page.getByRole('button', { name: 'Process files', exact: true }).click();
      await page.getByRole('button', { name: 'Save Records', exact: true }).waitFor({ timeout: 120000 });
      await page.waitForFunction(() => document.querySelectorAll('.js-plotly-plot').length >= 2, { timeout: 120000 });
      const charts = await page.locator('.js-plotly-plot').evaluateAll(nodes => nodes.map(node => ({ count: node.data?.[0]?.y?.length, values: node.data?.[0]?.y })));
      if (charts.some(chart => chart.count !== preview.records.length)) throw Error('TWL UT graph drops records');
      evidence.analysisCharts = charts;
      const tableCount = await page.locator('[role="row"][data-id]').count();
      if (tableCount !== 22) throw Error(`Expected 22 TWL rows, got ${tableCount}`);
      evidence.analysisTableCount = tableCount;
    }
    for (const feature of ['Analysis', 'Wire Wear Records', 'Dashboard', 'Projection', 'Remaining Life']) {
      await page.getByRole('tab', { name: feature, exact: true }).click();
      if (feature === 'Wire Wear Records') {
        await page.getByLabel('Line', { exact: true }).click();
        await page.getByRole('option', { name: 'TWL', exact: true }).click();
        await page.waitForTimeout(1500);
        if (resultsMode) {
          // The real save may still be running in the isolated background worker.
          await page.getByTestId('history-row-2026-09-07').waitFor({ timeout: 600000 });
          const downloading = page.waitForEvent('download');
          await page.getByRole('button', { name: 'Export Excel', exact: true }).click();
          const download = await downloading;
          const destination = path.join(__dirname, 'unified-ui-TWL-history.xlsx');
          await download.saveAs(destination);
          const XLSX = require('../../frontend/node_modules/xlsx');
          const book = XLSX.readFile(destination);
          const matrix = XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]], { header: 1 });
          if (matrix.length !== 2 || matrix[0].length !== 23 || matrix[1].filter(value => typeof value === 'number').length !== 22) throw Error('UI Excel does not match all 22 TL values');
          evidence.uiRecordsExport = { rows: matrix.length, columns: matrix[0].length, tlValues: 22 };
        }
      } else if (feature === 'Dashboard') {
        await page.getByRole('button', { name: 'TWL', exact: true }).click();
        await page.waitForTimeout(1000);
      } else if (feature !== 'Analysis') await page.waitForTimeout(1000);
      for (const width of [1366, 600, 390]) {
        await page.setViewportSize({ width, height: 1100 });
        await page.waitForTimeout(300);
        const check = await page.evaluate(() => ({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth,
          noHorizontalOverflow: document.documentElement.scrollWidth <= innerWidth,
          noSourceSelector: !document.body.innerText.includes('資料來源'),
          noLongNotice: !document.body.innerText.includes('依 Exception Report 每里程中位數計算 TL 平均。') }));
        evidence.checks.push({ feature, ...check });
        await page.screenshot({ path: path.join(__dirname, `unified-${resultsMode ? 'results' : 'cold'}-${feature.toLowerCase().replaceAll(' ', '-')}-${width}.png`), fullPage: true, timeout: 60000 });
      }
    }
    evidence.passed = evidence.pageErrors.length === 0 && evidence.badResponses.length === 0 && evidence.checks.every(check => check.noHorizontalOverflow && check.noSourceSelector && check.noLongNotice);
  } finally {
    fs.writeFileSync(path.join(__dirname, `unified-visual-${resultsMode ? 'results' : 'cold'}.json`), JSON.stringify(evidence, null, 2));
    await browser.close();
  }
  console.log(JSON.stringify(evidence));
  if (!evidence.passed) process.exitCode = 1;
})().catch(error => { console.error(error); process.exitCode = 1; });
