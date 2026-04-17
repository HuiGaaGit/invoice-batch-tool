const fs = require('fs/promises');
const path = require('path');
const xlsx = require('xlsx');
const { ensureDir, writeJson } = require('./common');

const RECORD_COLUMNS = [
  ['sourceName', '原文件名'],
  ['invoiceType', '发票类型'],
  ['invoiceCode', '发票代码'],
  ['invoiceNumber', '发票号码'],
  ['issueDate', '开票日期'],
  ['projectName', '项目摘要'],
  ['projectCategory', '项目大类'],
  ['projectItemsSummary', '项目明细摘要'],
  ['projectItemCount', '项目数'],
  ['amountWithoutTax', '不含税金额'],
  ['taxAmount', '税额'],
  ['totalAmount', '价税合计'],
  ['buyerName', '购买方'],
  ['sellerName', '销售方'],
  ['duplicateStatus', '查重状态'],
  ['duplicateCount', '重复数量'],
  ['duplicateTag', '查重标记'],
  ['verificationStatus', '验真状态'],
  ['verificationRoute', '验真路线'],
  ['verificationCheckedAt', '验真时间'],
  ['renamedFile', '重命名文件'],
  ['warnings', '警告']
];

function csvEscape(value) {
  const text = String(value ?? '');
  if (/[",\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function normalizeCellValue(record, column) {
  if (column === 'warnings') {
    return (record.warnings || []).join(' | ');
  }
  return record[column] ?? '';
}

function buildCsv(records) {
  const header = RECORD_COLUMNS.map(([column]) => column).join(',');
  const rows = records.map((record) => RECORD_COLUMNS.map(([column]) => (
    csvEscape(normalizeCellValue(record, column))
  )).join(','));
  return [header, ...rows].join('\n');
}

function buildMarkdown(records, summary) {
  const lines = [
    '# 发票整理结果',
    '',
    `- 总文件数：${summary.total}`,
    `- 已识别核心字段：${summary.identified}`,
    `- 重复文件数：${summary.duplicateFiles}`,
    `- 重复组数：${summary.duplicateGroups}`,
    `- 已完成验真：${summary.verifiedCount}`,
    `- 生成时间：${summary.generatedAt}`,
    '',
    '| 文件 | 项目摘要 | 项目大类 | 发票号码 | 开票日期 | 不含税金额 | 销售方 | 查重 | 验真状态 | 验真路线 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |'
  ];

  for (const record of records) {
    const duplicateMark = record.duplicateStatus === '重复'
      ? `${record.duplicateTag}`
      : (record.duplicateStatus || '');
    lines.push(`| ${record.sourceName || ''} | ${record.projectName || ''} | ${record.projectCategory || ''} | ${record.invoiceNumber || ''} | ${record.issueDate || ''} | ${record.amountWithoutTax || ''} | ${record.sellerName || ''} | ${duplicateMark} | ${record.verificationStatus || '未查验'} | ${record.verificationRoute || ''} |`);
  }

  return lines.join('\n');
}

function buildSummary(summary) {
  return {
    total: summary.total,
    identified: summary.identified,
    duplicateFiles: summary.duplicateFiles,
    duplicateGroups: summary.duplicateGroups,
    verifiedCount: summary.verifiedCount,
    generatedAt: summary.generatedAt
  };
}

function buildExcelWorkbook(records, summary) {
  const workbook = xlsx.utils.book_new();

  const summaryRows = [
    { 指标: '总文件数', 数值: summary.total },
    { 指标: '已识别核心字段', 数值: summary.identified },
    { 指标: '重复文件数', 数值: summary.duplicateFiles },
    { 指标: '重复组数', 数值: summary.duplicateGroups },
    { 指标: '已完成验真', 数值: summary.verifiedCount },
    { 指标: '生成时间', 数值: summary.generatedAt }
  ];
  const summarySheet = xlsx.utils.json_to_sheet(summaryRows);
  summarySheet['!cols'] = [
    { wch: 18 },
    { wch: 28 }
  ];
  xlsx.utils.book_append_sheet(workbook, summarySheet, '汇总');

  const detailRows = records.map((record) => {
    const row = {};
    for (const [column, label] of RECORD_COLUMNS) {
      row[label] = normalizeCellValue(record, column);
    }
    return row;
  });
  const detailSheet = xlsx.utils.json_to_sheet(detailRows);
  detailSheet['!cols'] = [
    { wch: 28 }, { wch: 14 }, { wch: 16 }, { wch: 14 }, { wch: 14 },
    { wch: 24 }, { wch: 18 }, { wch: 30 }, { wch: 10 }, { wch: 14 },
    { wch: 12 }, { wch: 14 }, { wch: 24 }, { wch: 24 }, { wch: 12 },
    { wch: 10 }, { wch: 12 }, { wch: 14 }, { wch: 18 }, { wch: 24 },
    { wch: 48 }, { wch: 40 }
  ];
  xlsx.utils.book_append_sheet(workbook, detailSheet, '发票明细');

  return workbook;
}

function resolveExcelOutputDir(outputDir, records) {
  const renamedFile = records.find((record) => record.renamedFile)?.renamedFile;
  return renamedFile ? path.dirname(renamedFile) : outputDir;
}

async function writeExcelReport(outputDir, records, summary) {
  const reportDir = resolveExcelOutputDir(outputDir, records);
  await ensureDir(reportDir);

  const excelPath = path.join(reportDir, '发票信息汇总.xlsx');
  const workbook = buildExcelWorkbook(records, buildSummary(summary));
  xlsx.writeFile(workbook, excelPath, { compression: true });
  return {
    excelPath,
    reportDir
  };
}

async function writeReports(outputDir, records) {
  await ensureDir(outputDir);

  const summary = {
    total: records.length,
    identified: records.filter((record) => record.completenessScore >= 50).length,
    duplicateFiles: records.filter((record) => record.duplicateStatus === '重复').length,
    duplicateGroups: new Set(records.filter((record) => record.duplicateStatus === '重复').map((record) => record.duplicateKey)).size,
    verifiedCount: records.filter((record) => record.verificationStatus && record.verificationStatus !== '未查验').length,
    generatedAt: new Date().toISOString()
  };

  const excelReport = await writeExcelReport(outputDir, records, summary);
  const reportPaths = {
    summaryJson: path.join(outputDir, 'summary.json'),
    summaryCsv: path.join(outputDir, 'summary.csv'),
    summaryMarkdown: path.join(outputDir, 'summary.md'),
    summaryExcel: excelReport.excelPath,
    reportDir: excelReport.reportDir
  };

  const payload = {
    summary,
    records,
    reportPaths
  };

  await writeJson(reportPaths.summaryJson, payload);
  await fs.writeFile(reportPaths.summaryCsv, buildCsv(records), 'utf8');
  await fs.writeFile(reportPaths.summaryMarkdown, buildMarkdown(records, summary), 'utf8');

  return payload;
}

module.exports = {
  writeReports
};
