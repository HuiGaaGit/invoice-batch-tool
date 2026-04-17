const fs = require('fs/promises');
const path = require('path');

const SUPPORTED_EXTENSIONS = new Set([
  '.pdf',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.bmp'
]);

const TEMPLATE_TOKEN_ALIASES = {
  sourceName: ['sourceName', '原文件名', '文件名'],
  issueDate: ['issueDate', '开票日期', '日期'],
  sellerName: ['sellerName', '销售方', '销方名称'],
  buyerName: ['buyerName', '购买方', '购方名称'],
  projectName: ['projectName', '项目名称', '商品名称'],
  projectCategory: ['projectCategory', '项目大类', '项目类别'],
  projectItemsSummary: ['projectItemsSummary', '项目摘要', '项目明细摘要'],
  projectItemCount: ['projectItemCount', '项目数量', '项目数'],
  invoiceCode: ['invoiceCode', '发票代码'],
  invoiceNumber: ['invoiceNumber', '发票号码'],
  amountWithoutTax: ['amountWithoutTax', '不含税金额'],
  taxAmount: ['taxAmount', '税额'],
  totalAmount: ['totalAmount', '价税合计', '含税金额', '发票总价', '总价'],
  duplicateTag: ['duplicateTag', '查重标记', '重复标记'],
  verificationStatus: ['verificationStatus', '验真状态']
};

async function ensureDir(dirPath) {
  await fs.mkdir(dirPath, { recursive: true });
}

function deepMerge(base, override) {
  if (!override || typeof override !== 'object' || Array.isArray(override)) {
    return override === undefined ? base : override;
  }

  const output = { ...(base || {}) };
  for (const [key, value] of Object.entries(override)) {
    output[key] = deepMerge(output[key], value);
  }
  return output;
}

function sanitizeFileName(input) {
  return String(input || '')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\.+$/g, '')
    .slice(0, 180);
}

async function resolveUniquePath(filePath) {
  const parsed = path.parse(filePath);
  let candidate = filePath;
  let index = 2;

  while (true) {
    try {
      await fs.access(candidate);
      candidate = path.join(parsed.dir, `${parsed.name} (${index})${parsed.ext}`);
      index += 1;
    } catch {
      return candidate;
    }
  }
}

function normalizeAmount(value) {
  if (value === undefined || value === null || value === '') {
    return '';
  }

  const raw = String(value)
    .replace(/[￥¥,\s]/g, '')
    .replace(/^[:：]/, '');
  const amount = Number(raw);
  return Number.isFinite(amount) ? amount.toFixed(2) : '';
}

function normalizeDate(value) {
  if (!value) {
    return '';
  }

  const compact = String(value).replace(/[^\d]/g, '');
  if (compact.length !== 8) {
    return '';
  }

  return `${compact.slice(0, 4)}-${compact.slice(4, 6)}-${compact.slice(6, 8)}`;
}

function compactDate(value) {
  return normalizeDate(value).replace(/-/g, '');
}

async function discoverInvoiceFiles(inputPath, recursive = true) {
  const fullPath = path.resolve(inputPath);
  const stat = await fs.stat(fullPath);

  if (stat.isFile()) {
    return SUPPORTED_EXTENSIONS.has(path.extname(fullPath).toLowerCase()) ? [fullPath] : [];
  }

  const results = [];
  const entries = await fs.readdir(fullPath, { withFileTypes: true });

  for (const entry of entries) {
    const entryPath = path.join(fullPath, entry.name);
    if (entry.isDirectory()) {
      if (recursive) {
        results.push(...(await discoverInvoiceFiles(entryPath, recursive)));
      }
      continue;
    }

    if (SUPPORTED_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
      results.push(entryPath);
    }
  }

  return results.sort((left, right) => left.localeCompare(right, 'zh-CN'));
}

async function readJson(filePath) {
  return JSON.parse(await fs.readFile(filePath, 'utf8'));
}

async function writeJson(filePath, data) {
  await fs.writeFile(filePath, JSON.stringify(data, null, 2), 'utf8');
}

function renderTemplate(template, record) {
  return template.replace(/\{([^}]+)\}/g, (_, token) => {
    const cleanToken = String(token || '').trim();
    const normalizedToken = Object.entries(TEMPLATE_TOKEN_ALIASES).find(([, aliases]) => aliases.includes(cleanToken))?.[0] || cleanToken;
    const value = record[normalizedToken];
    return sanitizeFileName(value || 'NA');
  });
}

function pickVerificationAmount(record) {
  return record.amountWithoutTax || record.totalAmount || '';
}

function parseCliArgs(argv) {
  const [command = 'run', ...rest] = argv;
  const flags = {};

  for (let index = 0; index < rest.length; index += 1) {
    const current = rest[index];
    if (!current.startsWith('--')) {
      continue;
    }

    const key = current.slice(2);
    const next = rest[index + 1];
    if (!next || next.startsWith('--')) {
      flags[key] = true;
      continue;
    }

    flags[key] = next;
    index += 1;
  }

  return { command, flags };
}

module.exports = {
  compactDate,
  deepMerge,
  discoverInvoiceFiles,
  ensureDir,
  normalizeAmount,
  normalizeDate,
  parseCliArgs,
  pickVerificationAmount,
  readJson,
  renderTemplate,
  resolveUniquePath,
  sanitizeFileName,
  TEMPLATE_TOKEN_ALIASES,
  writeJson
};
