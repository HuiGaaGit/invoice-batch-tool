const path = require('path');
const { compactDate, normalizeAmount, normalizeDate } = require('./common');

function cleanText(value) {
  return String(value || '')
    .replace(/\r/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/([\u4e00-\u9fa5])\s+(?=[\u4e00-\u9fa5])/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function matchFirst(text, patterns) {
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match?.[1]) {
      return match[1].trim();
    }
  }
  return '';
}

function parseQrPayload(qrText) {
  const parts = String(qrText || '').split(',').map((item) => item.trim()).filter(Boolean);
  if (parts.length < 7) {
    return {};
  }

  const code = /^\d{10,12}$/.test(parts[2]) ? parts[2] : '';
  const number = /^\d{8}$/.test(parts[3]) ? parts[3] : '';
  const amount = normalizeAmount(parts[4]);
  const date = normalizeDate(parts[5]);
  const checkCode = /^\d{6,20}$/.test(parts[6]) ? parts[6] : '';

  return {
    invoiceCode: code,
    invoiceNumber: number,
    totalAmount: amount,
    issueDate: date,
    checkCode
  };
}

function inferInvoiceType(text) {
  const source = cleanText(text);
  if (/数电发票/.test(source)) return '数电发票';
  if (/增值税专用发票/.test(source)) return '增值税专用发票';
  if (/增值税普通发票/.test(source)) return '增值税普通发票';
  if (/电子发票/.test(source)) return '电子发票';
  if (/发票/.test(source)) return '未细分发票';
  return '';
}

function extractFileHints(filePath) {
  const baseName = path.parse(filePath).name;
  const beforeInvoice = baseName.match(/^([\u4e00-\u9fa5A-Za-z（）()·]{2,30})发票/);
  const directMatch = baseName.match(/(\d{10,12})[_-](\d{8})[_-]([0-9]+(?:\.[0-9]{1,2})?)/);
  const serial20 = baseName.match(/(\d{20})/);
  const dateCompact = baseName.match(/(20\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01]))/);
  const namedEntity = beforeInvoice?.[1] || baseName
    .split(/[_-]/)
    .map((part) => part.trim())
    .find((part) => /[\u4e00-\u9fa5]{2,}/.test(part) && !/发票|金额|dzfp|副本/i.test(part));

  return {
    invoiceCode: directMatch?.[1] || (serial20?.[1] ? serial20[1].slice(0, 12) : ''),
    invoiceNumber: directMatch?.[2] || (serial20?.[1] ? serial20[1].slice(12) : ''),
    totalAmount: normalizeAmount(directMatch?.[3] || ''),
    issueDate: normalizeDate(dateCompact?.[1] || ''),
    namedEntity: namedEntity || ''
  };
}

function cleanEntityName(name, fileHints) {
  let output = String(name || '')
    .replace(/^(购买方信息|销售方信息|购方信息|销方信息|名称)+/, '')
    .replace(/^日(?=[\u4e00-\u9fa5])/, '')
    .trim();

  if (fileHints.namedEntity && output.startsWith(fileHints.namedEntity) && output.length > fileHints.namedEntity.length + 1) {
    output = output.slice(fileHints.namedEntity.length).trim();
  }

  return output;
}

function extractInvoiceIdentifiers(text, fileHints, qrFields) {
  let invoiceCode = qrFields.invoiceCode || fileHints.invoiceCode || matchFirst(text, [
    /发票代码[:：]?\s*([0-9]{10,12})/,
    /代码[:：]?\s*([0-9]{10,12})/
  ]);

  let invoiceNumber = qrFields.invoiceNumber || fileHints.invoiceNumber || matchFirst(text, [
    /发票号码[:：]?\s*([0-9]{8})/,
    /号码[:：]?\s*([0-9]{8})/
  ]);

  const serial20 = matchFirst(text, [/\b(\d{20})\b/]) || `${invoiceCode}${invoiceNumber}`;
  if ((!invoiceCode || !invoiceNumber) && /^\d{20}$/.test(serial20)) {
    invoiceCode = invoiceCode || serial20.slice(0, 12);
    invoiceNumber = invoiceNumber || serial20.slice(12);
  }

  return { invoiceCode, invoiceNumber };
}

function extractAllCurrencyAmounts(text) {
  return [...text.matchAll(/[￥¥]\s*([0-9]+(?:\.[0-9]{1,2})?)/g)]
    .map((match) => Number(match[1]))
    .filter((value) => Number.isFinite(value) && value >= 0);
}

function inferAmountTriple(amounts) {
  const tail = amounts.slice(-6);
  let best = null;

  for (let i = 0; i < tail.length; i += 1) {
    for (let j = i + 1; j < tail.length; j += 1) {
      for (let k = 0; k < tail.length; k += 1) {
        if (k === i || k === j) continue;
        const componentA = tail[i];
        const componentB = tail[j];
        const total = tail[k];
        const delta = Math.abs(componentA + componentB - total);
        if (delta > 0.05) continue;

        const score = total * 100 + (k >= tail.length - 2 ? 10 : 0);
        if (!best || score > best.score) {
          const taxAmount = Math.min(componentA, componentB);
          const amountWithoutTax = Math.max(componentA, componentB);
          best = { totalAmount: total, amountWithoutTax, taxAmount, score };
        }
      }
    }
  }

  return best;
}

function extractAmounts(text, fileHints, qrFields) {
  let totalAmount = qrFields.totalAmount || normalizeAmount(matchFirst(text, [
    /价税合计[\s\S]{0,40}?小写[\s\S]{0,20}?[￥¥]\s*([0-9]+(?:\.[0-9]{1,2})?)/,
    /价税合计[\s\S]{0,20}?[￥¥]\s*([0-9]+(?:\.[0-9]{1,2})?)/,
    /发票金额\s*([0-9]+(?:\.[0-9]{1,2})?)元/
  ])) || fileHints.totalAmount;

  let amountWithoutTax = normalizeAmount(matchFirst(text, [
    /开具金额\(不含税\)[:：]?\s*[￥¥]?\s*([0-9,.]+)/,
    /金额合计[:：]?\s*[￥¥]?\s*([0-9,.]+)/,
    /不含税金额[:：]?\s*[￥¥]?\s*([0-9,.]+)/
  ]));

  let taxAmount = normalizeAmount(matchFirst(text, [
    /税额合计[:：]?\s*[￥¥]?\s*([0-9,.]+)/,
    /税额[:：]?\s*[￥¥]?\s*([0-9,.]+)/
  ]));

  const inferred = inferAmountTriple(extractAllCurrencyAmounts(text));
  if (!amountWithoutTax && inferred) amountWithoutTax = normalizeAmount(inferred.amountWithoutTax);
  if (!taxAmount && inferred) taxAmount = normalizeAmount(inferred.taxAmount);
  if (!totalAmount && inferred) totalAmount = normalizeAmount(inferred.totalAmount);
  if (!totalAmount && amountWithoutTax && taxAmount) {
    totalAmount = normalizeAmount(Number(amountWithoutTax) + Number(taxAmount));
  }

  return { totalAmount, amountWithoutTax, taxAmount };
}

function extractEntityPairs(text) {
  const matches = [...text.matchAll(/([\u4e00-\u9fa5A-Za-z（）()·]{2,50})\s+([0-9A-Z]{15,20})/g)];
  const pairs = [];

  for (const match of matches) {
    const name = match[1]
      .replace(/^(名称[:：]?)?/, '')
      .replace(/^(销售方信息|购买方信息|购方信息|销方信息)/, '')
      .replace(/^名称/, '')
      .replace(/(统一社会信用代码|纳税人识别号).*$/, '')
      .trim();
    const taxId = match[2].trim();
    if (!/[\u4e00-\u9fa5]{2,}/.test(name) || /发票|开票日期|发票号码/.test(name)) continue;
    if (!pairs.find((item) => item.name === name && item.taxId === taxId)) {
      pairs.push({ name, taxId });
    }
  }

  return pairs;
}

function inferEntityOrder(text) {
  const buyerIndex = text.search(/购买方信息|购买方|购方信息|购方|息信方买购|买购方/);
  const sellerIndex = text.search(/销售方信息|销售方|销方信息|销方/);

  if (buyerIndex !== -1 && sellerIndex !== -1) {
    return buyerIndex <= sellerIndex ? 'buyer-first' : 'seller-first';
  }

  if (buyerIndex !== -1) return 'buyer-first';
  if (sellerIndex !== -1) return 'seller-first';
  return 'buyer-first';
}

function extractDate(text, fileHints, qrFields) {
  return qrFields.issueDate || normalizeDate(matchFirst(text, [
    /(20\d{2}[年./-]\d{1,2}[月./-]\d{1,2}日?)/,
    /日期[:：]?\s*(20\d{2}[年./-]\d{1,2}[月./-]\d{1,2}日?)/
  ])) || fileHints.issueDate;
}

function extractCheckCode(text, qrFields) {
  return (qrFields.checkCode || matchFirst(text, [
    /校验码(?:后?六位)?[:：]?\s*([0-9 ]{6,20})/,
    /验证码[:：]?\s*([0-9A-Z]{4,12})/
  ])).replace(/\s+/g, '');
}

function cleanProjectName(value) {
  return String(value || '')
    .replace(/^项目名称[:：]?\s*/, '')
    .replace(/^[*＊·•]+/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40);
}

function cleanProjectCategory(value) {
  return String(value || '')
    .replace(/^项目名称[:：]?\s*/, '')
    .replace(/^[*＊·•]+/, '')
    .replace(/\s+/g, '')
    .trim()
    .slice(0, 20);
}

function extractProjectEntries(text) {
  const patterns = [
    /\*([^*\n]{1,20})\*([^\n￥¥]{1,40}?)(?=\s+(?:-?\d+(?:\.\d+)?|[￥¥]|[0-9]{1,2}%|合计|价税))/g,
    /([^*·•\s]{2,20})[·•]([^\n￥¥]{1,40}?)(?=\s+(?:-?\d+(?:\.\d+)?|[￥¥]|[0-9]{1,2}%|合计|价税))/g
  ];
  const entries = [];
  const seen = new Set();

  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      const category = cleanProjectCategory(match[1]);
      const itemName = cleanProjectName(match[2]);
      if (!category && !itemName) continue;

      const key = `${category}|${itemName}`;
      if (seen.has(key)) continue;
      seen.add(key);
      entries.push({ category, itemName });
    }
  }

  return entries;
}

function extractProjectInfo(text) {
  const entries = extractProjectEntries(text);
  if (entries.length) {
    const categoryCounts = new Map();
    const uniqueItems = [];

    for (const entry of entries) {
      if (entry.category) {
        categoryCounts.set(entry.category, (categoryCounts.get(entry.category) || 0) + 1);
      }
      if (entry.itemName && !uniqueItems.includes(entry.itemName)) {
        uniqueItems.push(entry.itemName);
      }
    }

    const categories = [...categoryCounts.entries()]
      .sort((left, right) => right[1] - left[1])
      .map(([name]) => name);
    const dominantCategory = categories[0] || '';
    const projectCategory = categories.length <= 1
      ? dominantCategory
      : `${dominantCategory}等${categories.length}类`;
    const projectName = entries.length === 1
      ? (entries[0].itemName || entries[0].category || '')
      : (dominantCategory ? `${dominantCategory}等${entries.length}项` : `${uniqueItems[0] || '多项目'}等${entries.length}项`);
    const projectItemsSummaryBase = uniqueItems.slice(0, 3).join('、');
    const projectItemsSummary = uniqueItems.length > 3
      ? `${projectItemsSummaryBase}等${uniqueItems.length}项`
      : (projectItemsSummaryBase || projectName);

    return {
      projectName,
      projectCategory,
      projectItemsSummary,
      projectItemCount: entries.length,
      projectItems: entries.map((entry) => (
        entry.category && entry.itemName
          ? `${entry.category}·${entry.itemName}`
          : (entry.itemName || entry.category)
      ))
    };
  }

  const patterns = [
    /\*[^*\n]{1,30}\*([^\n￥¥]{1,50}?)(?=\s+(?:-?\d+(?:\.\d+)?|[￥¥]|[0-9]{1,2}%|合计|价税))/g,
    /项目名称[\s\S]{0,120}?\*[^*\n]{1,30}\*([^\n￥¥]{1,50}?)(?=\s+(?:-?\d+(?:\.\d+)?|[￥¥]|[0-9]{1,2}%|合计|价税))/g
  ];

  for (const pattern of patterns) {
    const match = pattern.exec(text);
    if (!match?.[1]) continue;
    const projectName = cleanProjectName(match[1]);
    if (projectName) {
      return {
        projectName,
        projectCategory: '',
        projectItemsSummary: projectName,
        projectItemCount: 1,
        projectItems: [projectName]
      };
    }
  }

  return {
    projectName: '',
    projectCategory: '',
    projectItemsSummary: '',
    projectItemCount: 0,
    projectItems: []
  };
}

function parseInvoiceText(payload) {
  const normalizedText = cleanText(payload.text);
  const qrFields = parseQrPayload(payload.qrText);
  const fileHints = extractFileHints(payload.filePath);
  const { invoiceCode, invoiceNumber } = extractInvoiceIdentifiers(normalizedText, fileHints, qrFields);
  const issueDate = extractDate(normalizedText, fileHints, qrFields);
  const { totalAmount, amountWithoutTax, taxAmount } = extractAmounts(normalizedText, fileHints, qrFields);
  const pairs = extractEntityPairs(normalizedText);
  const projectInfo = extractProjectInfo(normalizedText);

  let buyerName = '';
  let buyerTaxId = '';
  let sellerName = '';
  let sellerTaxId = '';

  if (pairs.length === 1) {
    sellerName = cleanEntityName(pairs[0].name, fileHints);
    sellerTaxId = pairs[0].taxId;
    buyerName = fileHints.namedEntity && fileHints.namedEntity !== sellerName ? fileHints.namedEntity : '';
  } else if (pairs.length >= 2) {
    const entityOrder = inferEntityOrder(normalizedText);
    if (entityOrder === 'seller-first') {
      sellerName = cleanEntityName(pairs[0].name, fileHints);
      sellerTaxId = pairs[0].taxId;
      buyerName = cleanEntityName(pairs[1].name, fileHints);
      buyerTaxId = pairs[1].taxId;
    } else {
      buyerName = cleanEntityName(pairs[0].name, fileHints);
      buyerTaxId = pairs[0].taxId;
      sellerName = cleanEntityName(pairs[1].name, fileHints);
      sellerTaxId = pairs[1].taxId;
    }
  }

  const record = {
    sourceFile: payload.filePath,
    sourceName: path.basename(payload.filePath),
    sourceType: payload.sourceType,
    extractor: payload.extractor,
    ocrConfidence: payload.ocrConfidence || 0,
    invoiceType: inferInvoiceType(normalizedText || payload.qrText),
    invoiceCode,
    invoiceNumber,
    issueDate,
    issueDateCompact: compactDate(issueDate),
    totalAmount,
    amountWithoutTax,
    taxAmount,
    checkCode: extractCheckCode(normalizedText, qrFields),
    buyerName,
    buyerTaxId,
    sellerName,
    sellerTaxId,
    projectName: projectInfo.projectName,
    projectCategory: projectInfo.projectCategory,
    projectItemsSummary: projectInfo.projectItemsSummary,
    projectItemCount: projectInfo.projectItemCount,
    projectItems: projectInfo.projectItems,
    qrText: payload.qrText || '',
    rawTextPreview: normalizedText.slice(0, 800),
    warnings: [...(payload.warnings || [])]
  };

  const requiredFields = ['invoiceCode', 'invoiceNumber', 'issueDate', 'amountWithoutTax'];
  record.missingFields = requiredFields.filter((key) => !record[key]);
  record.completenessScore = Math.round(((requiredFields.length - record.missingFields.length) / requiredFields.length) * 100);

  if (!record.amountWithoutTax && record.totalAmount) {
    record.warnings.push('未识别到不含税金额，验真时将回退使用价税合计金额。');
  }
  if (!normalizedText && !payload.qrText) {
    record.warnings.push('未提取到有效文本或二维码内容。');
  }

  return record;
}

module.exports = {
  parseInvoiceText
};
