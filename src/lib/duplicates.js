const { pickVerificationAmount } = require('./common');

function buildDuplicateKey(record) {
  const parts = [
    record.invoiceCode,
    record.invoiceNumber,
    record.issueDateCompact || '',
    pickVerificationAmount(record)
  ].map((item) => String(item || '').trim());

  const populated = parts.filter(Boolean);
  if (populated.length < 3) {
    return '';
  }

  return parts.join('|');
}

function markDuplicates(records) {
  const groups = new Map();

  for (const record of records) {
    const key = buildDuplicateKey(record);
    record.duplicateKey = key;
    if (!key) {
      record.duplicateStatus = '无法判重';
      record.duplicateCount = 0;
      record.duplicateIndex = 0;
      record.duplicateTag = '';
      continue;
    }

    const group = groups.get(key) || [];
    group.push(record);
    groups.set(key, group);
  }

  for (const group of groups.values()) {
    group.sort((left, right) => left.sourceName.localeCompare(right.sourceName, 'zh-CN'));
    if (group.length === 1) {
      group[0].duplicateStatus = '唯一';
      group[0].duplicateCount = 1;
      group[0].duplicateIndex = 1;
      group[0].duplicateTag = '';
      continue;
    }

    group.forEach((record, index) => {
      record.duplicateStatus = '重复';
      record.duplicateCount = group.length;
      record.duplicateIndex = index + 1;
      record.duplicateTag = `重复${index + 1}-${group.length}`;
    });
  }

  return records;
}

module.exports = {
  markDuplicates
};
