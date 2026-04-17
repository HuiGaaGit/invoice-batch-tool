const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { parseInvoiceText } = require('../src/lib/invoice-parser');
const { renderTemplate } = require('../src/lib/common');

test('parseInvoiceText extracts core invoice fields', () => {
  const samplePath = path.join(__dirname, '..', 'fixtures', 'sample-invoice.txt');
  const text = fs.readFileSync(samplePath, 'utf8');
  const record = parseInvoiceText({
    filePath: 'D:\\demo\\invoice-1.pdf',
    sourceType: 'pdf',
    extractor: 'unit-test',
    text
  });

  assert.equal(record.invoiceCode, '044002300111');
  assert.equal(record.invoiceNumber, '12345678');
  assert.equal(record.issueDate, '2026-03-15');
  assert.equal(record.amountWithoutTax, '100.00');
  assert.equal(record.totalAmount, '106.00');
  assert.equal(record.sellerName, '广州测试服务有限公司');
  assert.equal(record.missingFields.length, 0);
});

test('renderTemplate supports custom invoice field filenames', () => {
  const fileName = renderTemplate('{issueDate}_{sellerName}_{invoiceNumber}_{amountWithoutTax}', {
    issueDate: '2026-03-15',
    sellerName: '广州测试服务有限公司',
    invoiceNumber: '12345678',
    amountWithoutTax: '100.00'
  });

  assert.equal(fileName, '2026-03-15_广州测试服务有限公司_12345678_100.00');
});
