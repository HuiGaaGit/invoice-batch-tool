async function verifyRecord({ record, index, total, options, emit }) {
  const targetUrl = options.verifyUrl || options.loginUrl || options.baseUrl;

  emit?.({
    type: 'log',
    level: 'info',
    message: [
      `示例适配器已收到第 ${index}/${total} 张发票: ${record.sourceName || record.invoiceNumber || 'unknown'}`,
      options.systemName ? `系统: ${options.systemName}` : '',
      targetUrl ? `目标地址: ${targetUrl}` : ''
    ].filter(Boolean).join(' | ')
  });

  if (!options.baseUrl) {
    throw new Error([
      '这是一个示例适配器，请复制后按你的自有税务系统实现 verifyRecord。',
      'GUI 中填写的系统地址、登录页、查验页、账号、密码、storageStatePath 和 extraConfig，都会出现在 options 里。'
    ].join(' '));
  }

  return {
    status: '待人工复核',
    rawText: '请按你的税务系统返回结果组装这里的字段。',
    checkedAt: new Date().toISOString(),
    evidencePath: '',
    extra: {
      verificationRoute: 'private-system'
    }
  };
}

module.exports = {
  verifyRecord
};
