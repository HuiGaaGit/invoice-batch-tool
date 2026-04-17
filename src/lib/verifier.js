const path = require('path');
const { stdout } = require('process');
const { chromium } = require('playwright-core');
const { compactDate, ensureDir, pickVerificationAmount } = require('./common');

function parseVerificationStatus(bodyText) {
  const content = String(bodyText || '');
  if (/查验一致|票面信息一致|发票信息一致/.test(content)) return '查验一致';
  if (/查无此票/.test(content)) return '查无此票';
  if (/不一致/.test(content)) return '票面信息不一致';
  if (/超过.*查验5次|每天最多可查验5次/.test(content)) return '超过当日查验次数';
  if (/验证码错误|验证码输入错误/.test(content)) return '验证码错误';
  return '待人工复核';
}

const RESULT_TEXT_PATTERN = /查验一致|票面信息一致|发票信息一致|查无此票|验证码错误|验证码输入错误|超过.*查验5次|每天最多可查验5次|不一致|查验失败/;

async function fillInvoiceForm(page, record) {
  await page.goto('https://inv-veri.chinatax.gov.cn/', {
    waitUntil: 'networkidle',
    timeout: 60000
  });
  await page.waitForTimeout(1200);

  const inputs = page.locator('input');
  await inputs.nth(0).fill(record.invoiceCode || '');
  await inputs.nth(1).fill(record.invoiceNumber || '');
  await inputs.nth(2).fill(compactDate(record.issueDate));
  await inputs.nth(3).fill(pickVerificationAmount(record));
  await inputs.nth(4).focus();
}

function announceVerificationStep(context) {
  stdout.write(`\n[验真 ${context.index}/${context.total}] 已预填 ${context.record.sourceName}。\n`);
  stdout.write('请在浏览器中输入验证码并点击“查验”，系统检测到结果后会自动继续。\n');
}

async function waitForVerificationResult(page, options = {}, hooks = {}, context = {}) {
  const timeoutMs = options.timeoutMs || 10 * 60 * 1000;
  const pollMs = options.pollMs || 1000;
  const baselineText = await page.locator('body').innerText();
  const startedAt = Date.now();

  while (Date.now() - startedAt < timeoutMs) {
    await page.waitForTimeout(pollMs);
    const bodyText = await page.locator('body').innerText();
    const status = parseVerificationStatus(bodyText);
    const captchaValue = await page.locator('input').nth(4).inputValue().catch(() => '');
    const elapsedMs = Date.now() - startedAt;

    hooks.onProgress?.({
      phase: 'verify-waiting',
      current: context.index,
      total: context.total,
      record: context.record,
      elapsedMs,
      captchaFilled: Boolean(captchaValue)
    });

    if (status !== '待人工复核') {
      return { bodyText, status, elapsedMs };
    }

    if (bodyText !== baselineText && RESULT_TEXT_PATTERN.test(bodyText)) {
      return { bodyText, status: parseVerificationStatus(bodyText), elapsedMs };
    }
  }

  throw new Error(`等待税局查验结果超时（${Math.round(timeoutMs / 1000)} 秒）`);
}

async function verifyRecords(records, options = {}, hooks = {}) {
  const queue = records.filter((record) => (
    record.invoiceCode &&
    record.invoiceNumber &&
    record.issueDate &&
    pickVerificationAmount(record)
  ));

  if (!queue.length) {
    return records;
  }

  const screenshotsDir = path.join(options.outputDir, 'verification-screenshots');
  await ensureDir(screenshotsDir);

  const browser = await chromium.launch({
    channel: options.browser || 'msedge',
    headless: Boolean(options.headless)
  });
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  const page = await context.newPage();

  try {
    for (let index = 0; index < queue.length; index += 1) {
      const record = queue[index];
      hooks.onProgress?.({
        phase: 'verify-prefill',
        current: index + 1,
        total: queue.length,
        record
      });

      await fillInvoiceForm(page, record);
      const beforePath = path.join(screenshotsDir, `${index + 1}-${record.invoiceNumber || 'unknown'}-before.png`);
      await page.screenshot({ path: beforePath, fullPage: true });
      announceVerificationStep({
        index: index + 1,
        total: queue.length,
        record
      });

      hooks.onEvent?.({
        type: 'verify-awaiting',
        index: index + 1,
        total: queue.length,
        record,
        beforePath,
        timeoutMs: options.timeoutMs || 10 * 60 * 1000
      });

      let waited;
      try {
        waited = await waitForVerificationResult(page, options, hooks, {
          index: index + 1,
          total: queue.length,
          record
        });
      } catch (error) {
        const timeoutPath = path.join(screenshotsDir, `${index + 1}-${record.invoiceNumber || 'unknown'}-timeout.png`);
        await page.screenshot({ path: timeoutPath, fullPage: true });
        record.verificationStatus = '等待结果超时';
        record.verificationRoute = 'official-public';
        record.verificationCheckedAt = new Date().toISOString();
        record.verificationEvidence = timeoutPath;
        record.warnings = [...(record.warnings || []), error.message];
        hooks.onProgress?.({
          phase: 'verify-timeout',
          current: index + 1,
          total: queue.length,
          record
        });
        continue;
      }

      const afterPath = path.join(screenshotsDir, `${index + 1}-${record.invoiceNumber || 'unknown'}-after.png`);
      await page.screenshot({ path: afterPath, fullPage: true });

      record.verificationStatus = waited.status;
      record.verificationRoute = 'official-public';
      record.verificationCheckedAt = new Date().toISOString();
      record.verificationEvidence = afterPath;
      record.verificationRawText = waited.bodyText.slice(0, 2000);

      hooks.onProgress?.({
        phase: 'verify-complete',
        current: index + 1,
        total: queue.length,
        record
      });
    }
  } finally {
    await context.close();
    await browser.close();
  }

  return records;
}

module.exports = {
  verifyRecords
};
