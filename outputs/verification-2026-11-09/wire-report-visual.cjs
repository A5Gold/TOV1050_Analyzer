// UI fixtures only; real report numerical/API verification is wire-report-real.py.
const { chromium } = require('../../frontend/node_modules/@playwright/test');
const fs = require('fs');
const path = require('path');

(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1366, height: 1000 } });
  page.setDefaultTimeout(60000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const record = { line: 'TWL', branch: 'Mainline', direction: 'UP', track: 'UT', tension_length: 'TL-1', from_m: 98150.2, to_m: 98900, sample_count: 500, avg_wear_min: 12.67, sd: 0.18, wear_percentage: 1.54 };
  const source = { filename: '20260907_TWL_UT_MAINLINE_CEN_TSW_Exception_Report.xlsx', sha256: 'fixture', audit: { input_rows: 600, accepted_rows: 500, invalid_wear_rows: 1, unmapped_rows: 99, overlap_rows: 20 }, provenance: {} };
  const coverage = [{ line: 'TWL', branch: 'Mainline', track: 'UT', uploaded_ranges: [{ from_m: 98150.2, to_m: 98900 }], expected_tension_lengths: ['TL-1', 'TL-2'], detected_tension_lengths: ['TL-1'], missing_tension_lengths: ['TL-2'], expected_tasks: [], observed_tasks: ['U1'], missing_tasks: [], complete: false }];
  const preview = { records: [record], sources: [source], coverage, preview_digest: 'fixture', data_version: 0, can_save: true, statistics_mode: 'report_chainage_median' };
  let saved = false;
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    let body = {};
    if (url.pathname.endsWith('/health')) body = { status: 'ok', version: '2.0.1' };
    else if (url.pathname.endsWith('/tov1050/records')) body = { data_version: saved ? 1 : 0, cycles: saved ? [{ ...preview, id: 1, cycle_date: '2026-09-07' }] : [] };
    else if (url.pathname.endsWith('/tov1050/preview')) body = preview;
    else if (url.pathname.endsWith('/tov1050/save')) { saved = true; body = { id: 1, data_version: 1 }; }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
  const checks = [];
  const capture = async (surface, widths) => {
    for (const width of widths) {
      await page.setViewportSize({ width, height: 1100 });
      const check = await page.evaluate(() => ({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth, noHorizontalOverflow: document.documentElement.scrollWidth <= innerWidth }));
      checks.push({ surface, ...check });
      await page.screenshot({ path: path.join(__dirname, `wire-report-${surface}-${width}.png`), fullPage: true });
    }
    await page.setViewportSize({ width: 1366, height: 1000 });
  };
  const selectSource = async name => {
    await page.getByRole('combobox', { name: '資料來源', exact: true }).click();
    await page.getByRole('option', { name, exact: true }).click();
  };
  await page.goto('http://127.0.0.1:5190/', { waitUntil: 'domcontentloaded', timeout: 120000 });
  await page.getByRole('button', { name: 'Wear Calculator', exact: true }).click();
  await capture('tov640', [1366, 390]);
  await selectSource('TOV1050 · Exception Report');
  await page.getByLabel('TOV1050 Exception Report', { exact: true }).setInputFiles({ name: source.filename, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from('visual fixture') });
  await page.getByLabel('TOV1050 計算日期', { exact: true }).fill('2026-09-07');
  await page.getByRole('button', { name: '預覽 TOV1050 計算', exact: true }).click();
  await page.getByText('報表預覽：1 個 TL', { exact: true }).waitFor();
  await capture('preview', [1366, 600, 390]);
  const firstTab = await page.getByRole('tab', { selected: true }).getAttribute('id');
  await page.getByRole('button', { name: '新增計算分頁', exact: true }).click();
  if (await page.getByText('報表預覽：1 個 TL', { exact: true }).isVisible().catch(() => false)) throw new Error('Preview leaked to new calculation page');
  const calculationTabs = page.getByRole('tablist', { name: '計算分頁', exact: true });
  await calculationTabs.getByRole('tab').first().click();
  await page.getByText('報表預覽：1 個 TL', { exact: true }).waitFor();
  await page.getByRole('button', { name: '保存 TOV1050 結果', exact: true }).click();
  await page.getByText('已保存 2026-09-07，紀錄 #1。', { exact: true }).waitFor();
  await page.getByRole('tab', { name: 'Wire Wear Records', exact: true }).click();
  await page.getByRole('heading', { name: 'TOV1050 張力段磨耗紀錄', exact: true }).waitFor();
  await page.getByText('1 筆 TL 紀錄，1 個批次', { exact: true }).waitFor();
  await capture('records', [1366, 600, 390]);
  await page.getByRole('button', { name: 'Exception Generator', exact: true }).click();
  await page.getByRole('button', { name: 'Start New Analysis', exact: true }).click();
  const quick = page.getByRole('combobox', { name: 'Quick select run (TOV640 / TOV1050)', exact: true });
  await quick.fill('EAL');
  await page.getByRole('option', { name: /EAL · D1 · DT/ }).click();
  await page.getByRole('combobox', { name: 'Track', exact: true }).filter({ hasText: 'DN' }).waitFor();
  await capture('generator', [1366, 600, 390]);
  await page.setViewportSize({ width: 390, height: 1100 });
  const analyzeButton = page.getByRole('button', { name: 'Start Analysis', exact: true });
  await analyzeButton.scrollIntoViewIfNeeded();
  const actionBox = await analyzeButton.boundingBox();
  if (!actionBox || actionBox.y < 0 || actionBox.y + actionBox.height > 1100) throw new Error('Generator action is not reachable on narrow viewport');
  await page.screenshot({ path: path.join(__dirname, 'wire-report-generator-actions-390.png'), fullPage: true });
  fs.writeFileSync(path.join(__dirname, 'wire-report-visual.json'), JSON.stringify({ fixture_only: true, checks, pageErrors: errors, independentCalculationTabs: true, savedRecordsVisible: true, ealDtMappedDn: true, narrowGeneratorActionReachable: true }, null, 2));
  await browser.close();
  if (errors.length || checks.some(check => !check.noHorizontalOverflow)) process.exitCode = 1;
  console.log(JSON.stringify({ checks, pageErrors: errors }));
})().catch(error => { console.error(error); process.exit(1); });
