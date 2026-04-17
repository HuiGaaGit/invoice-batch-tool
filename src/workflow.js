const path = require('path');
const { extractPdfText } = require('./lib/pdf-extractor');
const { createImageExtractor } = require('./lib/image-extractor');
const { parseInvoiceText } = require('./lib/invoice-parser');
const { markDuplicates } = require('./lib/duplicates');
const { applyRename } = require('./lib/rename');
const { writeReports } = require('./lib/report-writer');
const { verifyRecords } = require('./lib/verifier');
const { verifyRecordsViaPrivateSystem } = require('./lib/private-verifier');
const { deepMerge, discoverInvoiceFiles, ensureDir, readJson } = require('./lib/common');

const DEFAULT_CONFIG = {
  inputDir: '.',
  outputDir: './output',
  recursive: true,
  rename: {
    enabled: true,
    mode: 'copy',
    template: '{开票日期}_{项目名称}_{发票总价}_{销售方}_{发票号码}'
  },
  ocr: {
    enabled: true,
    language: 'chi_sim+eng'
  },
  verification: {
    enabled: false,
    route: 'official-public',
    browser: 'msedge',
    headless: false,
    timeoutMs: 10 * 60 * 1000,
    privateSystem: {
      adapterPath: '',
      systemName: '',
      baseUrl: '',
      loginUrl: '',
      verifyUrl: '',
      username: '',
      password: '',
      storageStatePath: '',
      extraConfig: {}
    }
  }
};

function mergeRuntimeConfig(config = {}) {
  return deepMerge(DEFAULT_CONFIG, config);
}

function emit(hooks, payload) {
  hooks.onEvent?.(payload);
  if (payload.type === 'progress') hooks.onProgress?.(payload);
  if (payload.type === 'log') hooks.onLog?.(payload);
}

function getVerificationRoute(verificationConfig = {}) {
  return verificationConfig.route || 'official-public';
}

function getVerificationRouteLabel(route) {
  if (route === 'private-system') {
    return '自有税务系统适配器';
  }
  return '税局公网查验平台';
}

async function executeVerification(records, config, outputDir, hooks = {}) {
  const verificationConfig = config.verification || {};
  const route = getVerificationRoute(verificationConfig);
  const options = {
    outputDir,
    browser: verificationConfig.browser,
    headless: verificationConfig.headless,
    timeoutMs: verificationConfig.timeoutMs,
    pollMs: verificationConfig.pollMs,
    privateSystem: verificationConfig.privateSystem || {}
  };

  if (route === 'private-system') {
    return verifyRecordsViaPrivateSystem(records, options, hooks);
  }

  if (route !== 'official-public') {
    throw new Error(`不支持的验真路线: ${route}`);
  }

  return verifyRecords(records, options, hooks);
}

async function processFiles(config, hooks = {}) {
  const files = await discoverInvoiceFiles(config.inputDir, config.recursive);
  if (!files.length) {
    throw new Error(`在 ${path.resolve(config.inputDir)} 下未找到支持的 PDF 或图片文件。`);
  }

  emit(hooks, {
    type: 'progress',
    phase: 'discover',
    current: 0,
    total: files.length
  });

  const records = [];
  const imageExtractor = await createImageExtractor(config.ocr);

  try {
    for (let index = 0; index < files.length; index += 1) {
      const filePath = files[index];
      emit(hooks, {
        type: 'progress',
        phase: 'extract',
        current: index + 1,
        total: files.length,
        filePath
      });

      try {
        const extension = path.extname(filePath).toLowerCase();
        let record;
        if (extension === '.pdf') {
          const pdf = await extractPdfText(filePath, config.pdf || {});
          record = parseInvoiceText({
            filePath,
            sourceType: 'pdf',
            extractor: pdf.extractor,
            text: pdf.text,
            warnings: pdf.warnings
          });
        } else {
          const image = await imageExtractor.extract(filePath);
          record = parseInvoiceText({
            filePath,
            sourceType: 'image',
            extractor: image.extractor,
            text: image.text,
            qrText: image.qrText,
            ocrConfidence: image.confidence
          });
        }

        records.push(record);
        if (record.warnings?.length) {
          emit(hooks, {
            type: 'log',
            level: 'warn',
            message: `${record.sourceName}: ${record.warnings.join('；')}`
          });
        }
      } catch (error) {
        const failed = {
          sourceFile: filePath,
          sourceName: path.basename(filePath),
          sourceType: path.extname(filePath).slice(1).toLowerCase(),
          extractor: 'failed',
          invoiceType: '',
          invoiceCode: '',
          invoiceNumber: '',
          issueDate: '',
          issueDateCompact: '',
          totalAmount: '',
          amountWithoutTax: '',
          taxAmount: '',
          projectName: '',
          buyerName: '',
          sellerName: '',
          duplicateStatus: '无法判重',
          duplicateCount: 0,
          duplicateIndex: 0,
          duplicateTag: '',
          missingFields: ['invoiceCode', 'invoiceNumber', 'issueDate', 'amountWithoutTax'],
          completenessScore: 0,
          warnings: [`处理失败: ${error.message}`]
        };
        records.push(failed);
        emit(hooks, {
          type: 'log',
          level: 'error',
          message: `${failed.sourceName}: ${error.message}`
        });
      }
    }
  } finally {
    await imageExtractor.dispose();
  }

  return records;
}

async function runWorkflow(inputConfig = {}, hooks = {}) {
  const config = mergeRuntimeConfig(inputConfig);
  const outputDir = path.resolve(config.outputDir);
  await ensureDir(outputDir);

  emit(hooks, {
    type: 'log',
    level: 'info',
    message: `开始处理目录: ${path.resolve(config.inputDir)}`
  });

  let records = await processFiles(config, hooks);
  records = markDuplicates(records);

  emit(hooks, {
    type: 'progress',
    phase: 'deduplicate',
    current: records.length,
    total: records.length
  });

  if (config.verification?.enabled) {
    emit(hooks, {
      type: 'log',
      level: 'info',
      message: `当前验真路线: ${getVerificationRouteLabel(getVerificationRoute(config.verification))}`
    });
    records = await executeVerification(records, config, outputDir, hooks);
  } else {
    for (const record of records) {
      record.verificationStatus = '未查验';
    }
  }

  emit(hooks, {
    type: 'progress',
    phase: 'rename',
    current: 0,
    total: records.length
  });

  await applyRename(records, config.rename, outputDir);
  const payload = await writeReports(outputDir, records);

  emit(hooks, {
    type: 'complete',
    payload: {
      outputDir,
      reportPaths: payload.reportPaths,
      summary: payload.summary,
      records
    }
  });

  return {
    outputDir,
    reportPaths: payload.reportPaths,
    summary: payload.summary,
    records
  };
}

async function verifyFromSummary(summaryPath, inputConfig = {}, hooks = {}) {
  const config = mergeRuntimeConfig(inputConfig);
  const outputDir = path.resolve(config.outputDir);
  const payload = await readJson(path.resolve(summaryPath));
  payload.records = markDuplicates(payload.records);

  emit(hooks, {
    type: 'log',
    level: 'info',
    message: `当前验真路线: ${getVerificationRouteLabel(getVerificationRoute(config.verification))}`
  });

  await executeVerification(payload.records, config, outputDir, hooks);

  const written = await writeReports(outputDir, payload.records);
  return {
    outputDir,
    reportPaths: written.reportPaths,
    summary: written.summary,
    records: payload.records
  };
}

module.exports = {
  DEFAULT_CONFIG,
  mergeRuntimeConfig,
  runWorkflow,
  verifyFromSummary
};
