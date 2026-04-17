const assert = require('node:assert/strict');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { parseInvoiceText } = require('../src/lib/invoice-parser');
const { renderTemplate } = require('../src/lib/common');
const { markDuplicates } = require('../src/lib/duplicates');
const { applyRename } = require('../src/lib/rename');
const { verifyRecordsViaPrivateSystem } = require('../src/lib/private-verifier');
const { writeReports } = require('../src/lib/report-writer');
const xlsx = require('xlsx');

async function testParser() {
  const samplePath = path.join(__dirname, '..', 'fixtures', 'sample-invoice.txt');
  const text = fs.readFileSync(samplePath, 'utf8');
  const record = parseInvoiceText({
    filePath: 'D:\\demo\\invoice-1.pdf',
    sourceType: 'pdf',
    extractor: 'test-runner',
    text
  });

  assert.equal(record.invoiceCode, '044002300111');
  assert.equal(record.invoiceNumber, '12345678');
  assert.equal(record.issueDate, '2026-03-15');
  assert.equal(record.amountWithoutTax, '100.00');
  assert.equal(record.totalAmount, '106.00');
  assert.equal(record.sellerName, '广州测试服务有限公司');
  assert.equal(record.projectName, '服务费');
}

function testCorporateBuyerSellerOrder() {
  const text = [
    '电子发票（普通发票）',
    '发票号码：',
    '开票日期：',
    '息信方买购名称：',
    '统一社会信用代码 / 纳税人识别号：',
    '销售方信息名称：',
    '统一社会信用代码 / 纳税人识别号：',
    '26127000000159761012',
    '2026年03月20日',
    '广东恒唯信信息科技有限公司 914401065721581888',
    '摩拜信息技术有限公司 91120116MA05T7U42D',
    '*经营租赁*租赁服务 1 1.33 1.33 13% 0.17 ¥1.33 ¥0.17 ¥1.50'
  ].join(' ');

  const record = parseInvoiceText({
    filePath: 'D:\\demo\\摩拜信息技术有限公司_发票金额1.50元.pdf',
    sourceType: 'pdf',
    extractor: 'unit-test',
    text
  });

  assert.equal(record.invoiceCode, '261270000001');
  assert.equal(record.invoiceNumber, '59761012');
  assert.equal(record.buyerName, '广东恒唯信信息科技有限公司');
  assert.equal(record.buyerTaxId, '914401065721581888');
  assert.equal(record.sellerName, '摩拜信息技术有限公司');
  assert.equal(record.sellerTaxId, '91120116MA05T7U42D');
}

function testMultiProjectCategorySummary() {
  const text = [
    '电子发票（普通发票） 发票号码： 开票日期： 销售方信息统一社会信用代码/纳税人识别号： 名称： 购买方信息统一社会信用代码/纳税人识别号： 名称：',
    '26442000000348630916 2026年01月11日 许嘉杰 广东永旺天河城商业有限公司 91440000617412873Y',
    '项目名称规格型号单位数量单价金额税率/征收率税额',
    '*焙烤食品*乐天小熊饼干 33g 盒 1 6.9911504424779 6.99 13% 0.91',
    '宇治抹茶味夹心饼干33g *焙烤食品*乐天小熊饼干 -0.49 13% -0.06',
    '宇治抹茶味夹心饼干33g *焙烤食品*波力海苔点心 160g 袋 1 14.9557522123894 14.96 13% 1.94',
    '面160g *焙烤食品*波力海苔点心 -1.04 13% -0.14',
    '面160g *糖果类食品*明治雪吻巧 55g 盒 1 20.2654867256637 20.27 13% 2.63',
    '克力（抹茶味）55g *糖果类食品*明治雪吻巧 -5.55 13% -0.72'
  ].join(' ');

  const record = parseInvoiceText({
    filePath: 'D:\\demo\\dzfp_26442000000348630916_许嘉杰_20260111174431.pdf',
    sourceType: 'pdf',
    extractor: 'unit-test',
    text
  });

  assert.equal(record.projectCategory, '焙烤食品等2类');
  assert.equal(record.projectName, '焙烤食品等3项');
  assert.equal(record.projectItemCount, 3);
  assert.ok(Array.isArray(record.projectItems));
  assert.ok(record.projectItems.includes('焙烤食品·乐天小熊饼干'));
  assert.ok(record.projectItems.includes('焙烤食品·波力海苔点心'));
  assert.ok(record.projectItems.includes('糖果类食品·明治雪吻巧'));
}

function testTemplate() {
  const fileName = renderTemplate('{开票日期}_{项目名称}_{发票总价}_{销售方}_{发票号码}', {
    issueDate: '2026-03-15',
    projectName: '服务费',
    totalAmount: '106.00',
    sellerName: '广州测试服务有限公司',
    invoiceNumber: '12345678'
  });

  assert.equal(fileName, '2026-03-15_服务费_106.00_广州测试服务有限公司_12345678');

  const legacyFileName = renderTemplate('{issueDate}_{projectName}_{amountWithoutTax}_{sellerName}_{invoiceNumber}', {
    issueDate: '2026-03-15',
    projectName: '服务费',
    amountWithoutTax: '100.00',
    sellerName: '广州测试服务有限公司',
    invoiceNumber: '12345678'
  });

  assert.equal(legacyFileName, '2026-03-15_服务费_100.00_广州测试服务有限公司_12345678');

  const spacedChineseFileName = renderTemplate('{ 开票日期 }_{ 项目名称 }', {
    issueDate: '2026-03-15',
    projectName: '服务费'
  });

  assert.equal(spacedChineseFileName, '2026-03-15_服务费');

  const totalAliasFileName = renderTemplate('{发票总价}_{总价}_{价税合计}', {
    totalAmount: '106.00'
  });

  assert.equal(totalAliasFileName, '106.00_106.00_106.00');
}

function testDuplicates() {
  const records = markDuplicates([
    { sourceName: 'a.pdf', invoiceCode: '044002300111', invoiceNumber: '12345678', issueDateCompact: '20260315', amountWithoutTax: '100.00' },
    { sourceName: 'b.pdf', invoiceCode: '044002300111', invoiceNumber: '12345678', issueDateCompact: '20260315', amountWithoutTax: '100.00' },
    { sourceName: 'c.pdf', invoiceCode: '044002300111', invoiceNumber: '87654321', issueDateCompact: '20260315', amountWithoutTax: '200.00' }
  ]);

  assert.equal(records[0].duplicateStatus, '重复');
  assert.equal(records[1].duplicateTag, '重复2-2');
  assert.equal(records[2].duplicateStatus, '唯一');
}

async function testRename() {
  const workspace = path.join(__dirname, '..', 'output-rename-check');
  const sourceDir = path.join(workspace, 'src');
  const explicitDir = path.join(workspace, 'explicit');
  await fsp.rm(workspace, { recursive: true, force: true });
  await fsp.mkdir(sourceDir, { recursive: true });
  await fsp.mkdir(explicitDir, { recursive: true });
  const fileA = path.join(sourceDir, 'a.png');
  const fileB = path.join(sourceDir, 'b.png');
  const fileC = path.join(sourceDir, 'c.png');
  await fsp.writeFile(fileA, 'a');
  await fsp.writeFile(fileB, 'b');
  await fsp.writeFile(fileC, 'c');

  const records = [
    {
      sourceFile: fileA,
      issueDate: '2026-03-15',
      sellerName: '广州测试服务有限公司',
      projectName: '服务费',
      invoiceNumber: '12345678',
      totalAmount: '106.00',
      amountWithoutTax: '100.00',
      duplicateTag: '重复1-2'
    },
    {
      sourceFile: fileB,
      issueDate: '2026-03-15',
      sellerName: '广州测试服务有限公司',
      projectName: '服务费',
      invoiceNumber: '12345678',
      totalAmount: '106.00',
      amountWithoutTax: '100.00',
      duplicateTag: '重复2-2'
    }
  ];

  await applyRename(records, {
    enabled: true,
    mode: 'copy',
    template: '{开票日期}_{项目名称}_{发票总价}_{销售方}_{发票号码}'
  }, workspace);

  const renamedStem = path.parse(records[0].renamedFile).name;
  assert.match(renamedStem, /^2026-03-15_服务费_106\.00_/);
  assert.match(records[0].renamedFile, /服务费/);
  assert.match(records[0].renamedFile, /重复1-2/);
  assert.match(records[1].renamedFile, /重复2-2/);

  const explicitDuplicateRecord = [{
    sourceFile: fileC,
    issueDate: '2026-03-15',
    projectName: '服务费',
    amountWithoutTax: '100.00',
    sellerName: '广州测试服务有限公司',
    invoiceNumber: '12345678',
    duplicateTag: '重复1-2'
  }];

  await applyRename(explicitDuplicateRecord, {
    enabled: true,
    mode: 'copy',
    template: '{开票日期}_{项目名称}_{查重标记}'
  }, explicitDir);

  const explicitStem = path.parse(explicitDuplicateRecord[0].renamedFile).name;
  assert.equal(explicitStem, '2026-03-15_服务费_重复1-2');
}

async function testPrivateVerifier() {
  const records = [{
    sourceFile: 'D:\\demo\\invoice-1.pdf',
    sourceName: 'invoice-1.pdf',
    invoiceCode: '044002300111',
    invoiceNumber: '12345678',
    issueDate: '2026-03-15',
    amountWithoutTax: '100.00'
  }];

  const adapterPath = path.join(__dirname, 'fixtures', 'mock-private-verifier.js');
  const logs = [];
  await verifyRecordsViaPrivateSystem(records, {
    privateSystem: {
      adapterPath
    }
  }, {
    onLog(event) {
      logs.push(event.message);
    }
  });

  assert.equal(records[0].verificationStatus, '查验一致');
  assert.equal(records[0].verificationRawText, 'mock-result:12345678');
  assert.equal(records[0].verificationCheckedAt, '2026-04-04T00:00:00.000Z');
  assert.equal(records[0].verificationEvidence, 'mock-evidence-1.png');
  assert.equal(records[0].verificationRoute, 'private-system');
  assert.equal(records[0].privateVerifierNote, 'mock-1');
  assert.ok(logs.some((message) => message.includes('已加载自有税务系统适配器')));
}

async function testExcelReport() {
  const workspace = path.join(__dirname, '..', 'output-report-check');
  const renamedDir = path.join(workspace, 'renamed');
  await fsp.mkdir(renamedDir, { recursive: true });
  const renamedFile = path.join(renamedDir, '2026-03-15_服务费_100.00_广州测试服务有限公司_12345678.pdf');
  await fsp.writeFile(renamedFile, 'demo');

  const records = [{
    sourceFile: 'D:\\demo\\invoice-1.pdf',
    sourceName: 'invoice-1.pdf',
    invoiceType: '电子发票',
    invoiceCode: '044002300111',
    invoiceNumber: '12345678',
    issueDate: '2026-03-15',
    projectName: '服务费',
    amountWithoutTax: '100.00',
    taxAmount: '6.00',
    totalAmount: '106.00',
    buyerName: '广州甲方科技有限公司',
    sellerName: '广州测试服务有限公司',
    duplicateStatus: '唯一',
    duplicateCount: 1,
    duplicateTag: '',
    verificationStatus: '查验一致',
    verificationRoute: 'private-system',
    verificationCheckedAt: '2026-04-04T00:00:00.000Z',
    renamedFile,
    warnings: [],
    completenessScore: 100
  }];

  const payload = await writeReports(workspace, records);
  const excelPath = path.join(renamedDir, '发票信息汇总.xlsx');
  assert.equal(payload.reportPaths.summaryExcel, excelPath);
  assert.equal(payload.reportPaths.reportDir, renamedDir);
  assert.ok(fs.existsSync(excelPath));

  const workbook = xlsx.readFile(excelPath);
  assert.deepEqual(workbook.SheetNames, ['汇总', '发票明细']);

  const detailRows = xlsx.utils.sheet_to_json(workbook.Sheets['发票明细']);
  assert.equal(detailRows.length, 1);
  assert.equal(detailRows[0].项目摘要, '服务费');
  assert.equal(detailRows[0].项目大类, '');
  assert.equal(detailRows[0].不含税金额, '100.00');
  assert.equal(detailRows[0].验真路线, 'private-system');
  assert.equal(detailRows[0].重命名文件, renamedFile);
}

async function main() {
  await testParser();
  testCorporateBuyerSellerOrder();
  testMultiProjectCategorySummary();
  testTemplate();
  testDuplicates();
  await testRename();
  await testPrivateVerifier();
  await testExcelReport();
  console.log('all-tests-passed');
}

main().catch((error) => {
  console.error(error.stack || error.message || String(error));
  process.exit(1);
});
