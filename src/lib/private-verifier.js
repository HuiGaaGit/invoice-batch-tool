const path = require('path');
const { pickVerificationAmount } = require('./common');

function normalizeAdapterResult(result = {}) {
  return {
    status: result.status || '待人工复核',
    rawText: result.rawText || '',
    checkedAt: result.checkedAt || new Date().toISOString(),
    evidencePath: result.evidencePath || '',
    extra: result.extra || {}
  };
}

function resolveAdapterPath(adapterPath) {
  if (!adapterPath) {
    throw new Error('你选择了“自有税务系统适配器”，但还没有配置适配器脚本路径。');
  }

  return path.isAbsolute(adapterPath)
    ? adapterPath
    : path.resolve(process.cwd(), adapterPath);
}

function loadAdapter(adapterPath) {
  const resolvedPath = resolveAdapterPath(adapterPath);
  delete require.cache[resolvedPath];
  // eslint-disable-next-line global-require, import/no-dynamic-require
  const adapter = require(resolvedPath);
  if (typeof adapter.verifyRecord !== 'function') {
    throw new Error(`适配器缺少 verifyRecord(recordContext) 导出函数: ${resolvedPath}`);
  }
  return { adapter, resolvedPath };
}

async function verifyRecordsViaPrivateSystem(records, options = {}, hooks = {}) {
  const queue = records.filter((record) => (
    record.invoiceCode &&
    record.invoiceNumber &&
    record.issueDate &&
    pickVerificationAmount(record)
  ));

  if (!queue.length) {
    return records;
  }

  const { adapter, resolvedPath } = loadAdapter(options.privateSystem?.adapterPath);
  hooks.onLog?.({
    type: 'log',
    level: 'info',
    message: `已加载自有税务系统适配器: ${resolvedPath}`
  });

  for (let index = 0; index < queue.length; index += 1) {
    const record = queue[index];
    hooks.onProgress?.({
      phase: 'private-verify-start',
      current: index + 1,
      total: queue.length,
      record
    });

    try {
      const result = normalizeAdapterResult(await adapter.verifyRecord({
        record,
        index: index + 1,
        total: queue.length,
        options: options.privateSystem || {},
        emit(payload) {
          hooks.onEvent?.(payload);
        }
      }));

      record.verificationStatus = result.status;
      record.verificationRoute = 'private-system';
      record.verificationCheckedAt = result.checkedAt;
      record.verificationEvidence = result.evidencePath;
      record.verificationRawText = result.rawText.slice(0, 2000);
      Object.assign(record, result.extra);
    } catch (error) {
      record.verificationStatus = '私有系统校验失败';
      record.verificationRoute = 'private-system';
      record.verificationCheckedAt = new Date().toISOString();
      record.warnings = [...(record.warnings || []), `私有系统校验失败: ${error.message}`];
      hooks.onLog?.({
        type: 'log',
        level: 'error',
        message: `${record.sourceName}: 私有系统校验失败: ${error.message}`
      });
    }

    hooks.onProgress?.({
      phase: 'private-verify-complete',
      current: index + 1,
      total: queue.length,
      record
    });
  }

  return records;
}

module.exports = {
  verifyRecordsViaPrivateSystem
};
