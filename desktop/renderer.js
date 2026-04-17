const state = {
  records: [],
  summary: null,
  logs: [],
  selectedSource: '',
  busy: false,
  outputDir: '',
  reportDir: '',
  summaryExcel: '',
  currentVerify: null,
  defaultRenameTemplate: '{开票日期}_{项目名称}_{发票总价}_{销售方}_{发票号码}',
  customRenameTemplate: ''
};

const refs = {};
const invoiceAppApi = window.invoiceApp;
const RENAME_TEMPLATE_FIELDS = [
  { label: '开票日期', token: '{开票日期}' },
  { label: '项目名称', token: '{项目名称}' },
  { label: '项目大类', token: '{项目大类}' },
  { label: '项目摘要', token: '{项目摘要}' },
  { label: '发票总价', token: '{发票总价}' },
  { label: '不含税金额', token: '{不含税金额}' },
  { label: '税额', token: '{税额}' },
  { label: '价税合计', token: '{价税合计}' },
  { label: '销售方', token: '{销售方}' },
  { label: '购买方', token: '{购买方}' },
  { label: '发票代码', token: '{发票代码}' },
  { label: '发票号码', token: '{发票号码}' },
  { label: '查重标记', token: '{查重标记}' },
  { label: '验真状态', token: '{验真状态}' },
  { label: '原文件名', token: '{原文件名}' }
];

function getErrorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

function getInvoiceApp() {
  if (!invoiceAppApi) {
    throw new Error('桌面桥接未注入，请从 Electron 主程序启动“发票整理台”，不要直接双击打开 HTML 文件。');
  }
  return invoiceAppApi;
}

function reportGuiError(context, error) {
  const message = getErrorMessage(error);
  console.error(`[GUI] ${context}`, error);

  if (refs.statusTitle) {
    refs.statusTitle.textContent = '界面异常';
  }
  if (refs.statusText) {
    refs.statusText.textContent = `${context}：${message}`;
  }
  if (refs.logView) {
    const time = new Date().toLocaleTimeString('zh-CN', { hour12: false });
    refs.logView.insertAdjacentHTML(
      'afterbegin',
      `<div class="log-item error"><strong>[${time}]</strong> ${context}：${message}</div>`
    );
  }
}

function setRefValue(refName, value) {
  const element = refs[refName];
  if (!element) {
    reportGuiError(`未找到控件 #${refName}`, new Error('DOM 节点缺失'));
    return;
  }
  element.value = value ?? '';
}

function bindEvent(refName, eventName, handler) {
  const element = refs[refName];
  if (!element) {
    reportGuiError(`未找到控件 #${refName}`, new Error('DOM 节点缺失'));
    return;
  }

  element.addEventListener(eventName, async (event) => {
    try {
      await handler(event);
    } catch (error) {
      reportGuiError(`#${refName} 的 ${eventName} 事件执行失败`, error);
    }
  });
}

function guessOutputDir(inputDir) {
  return inputDir ? `${inputDir}\\invoice-tool-output` : '';
}

function isPrivateVerificationRoute(route) {
  return route === 'private-system';
}

function getVerificationRouteLabel(route) {
  return isPrivateVerificationRoute(route)
    ? '自有税务系统适配器'
    : '税局公网查验平台';
}

function formatVerificationRoute(route) {
  return route ? getVerificationRouteLabel(route) : '未验真';
}

function getDefaultRenameTemplate() {
  return state.defaultRenameTemplate || '{开票日期}_{项目名称}_{发票总价}_{销售方}_{发票号码}';
}

function isCustomRenameTemplate() {
  return refs.renameTemplatePreset?.value === 'custom';
}

function syncRenameTemplateInput() {
  if (!refs.renameTemplate || !refs.renameTemplatePreset) {
    return;
  }

  const defaultTemplate = getDefaultRenameTemplate();
  const customMode = isCustomRenameTemplate();

  refs.renameTemplate.readOnly = !customMode;

  if (customMode) {
    refs.renameTemplate.value = state.customRenameTemplate || defaultTemplate;
    return;
  }

  refs.renameTemplate.value = defaultTemplate;
}

function getRenameTemplateValue() {
  if (!isCustomRenameTemplate()) {
    return getDefaultRenameTemplate();
  }

  return refs.renameTemplate.value.trim() || getDefaultRenameTemplate();
}

function insertTextAtCursor(input, text) {
  if (!input) {
    return;
  }

  const start = input.selectionStart ?? input.value.length;
  const end = input.selectionEnd ?? input.value.length;
  const before = input.value.slice(0, start);
  const after = input.value.slice(end);
  input.value = `${before}${text}${after}`;
  const cursor = start + text.length;
  input.focus();
  input.setSelectionRange(cursor, cursor);
}

function ensureCustomRenameTemplateMode() {
  if (isCustomRenameTemplate()) {
    return;
  }

  state.customRenameTemplate = refs.renameTemplate.value || getDefaultRenameTemplate();
  refs.renameTemplatePreset.value = 'custom';
  syncRenameTemplateInput();
}

function insertRenameFieldToken(token) {
  ensureCustomRenameTemplateMode();
  insertTextAtCursor(refs.renameTemplate, token);
  state.customRenameTemplate = refs.renameTemplate.value;
}

function renderRenameFieldButtons() {
  if (!refs.renameFieldButtons) {
    return;
  }

  refs.renameFieldButtons.innerHTML = '';
  RENAME_TEMPLATE_FIELDS.forEach((field) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'template-chip';
    button.textContent = field.label;
    button.title = `插入 ${field.token}`;
    button.addEventListener('click', () => insertRenameFieldToken(field.token));
    refs.renameFieldButtons.appendChild(button);
  });
}

function formatJsonInput(value) {
  if (!value || typeof value !== 'object' || !Object.keys(value).length) {
    return '';
  }
  return JSON.stringify(value, null, 2);
}

function parseExtraConfigInput(text) {
  const trimmed = text.trim();
  if (!trimmed) {
    return {};
  }

  try {
    const parsed = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('额外参数 JSON 必须是对象。');
    }
    return parsed;
  } catch (error) {
    throw new Error(`额外参数 JSON 格式不正确: ${error.message}`);
  }
}

function cacheRefs() {
  [
    'inputDir', 'outputDir', 'summaryPath', 'recursive', 'ocrEnabled', 'renameEnabled', 'verifyEnabled',
    'verifyRoute', 'adapterConfigBlock', 'adapterPath', 'privateSystemName', 'privateBaseUrl',
    'privateLoginUrl', 'privateVerifyUrl', 'privateUsername', 'privatePassword',
    'privateStorageStatePath', 'privateExtraConfig', 'renameTemplatePreset', 'renameTemplate',
    'renameFieldButtons', 'renameMode', 'runBtn', 'scanVerifyBtn', 'verifySummaryBtn',
    'openExcelBtn', 'openOutputBtn', 'pickInputBtn', 'pickOutputBtn', 'pickSummaryBtn',
    'pickAdapterBtn', 'pickStorageBtn', 'recordFilter', 'recordTable', 'detailView', 'logView',
    'statusTitle', 'statusText', 'progressPhase', 'progressCount', 'progressBar', 'sumTotal',
    'sumIdentified', 'sumDuplicateFiles', 'sumDuplicateGroups', 'sumVerified', 'verifyModal',
    'verifyTitle', 'verifyText', 'openVerifyShotBtn'
  ].forEach((id) => {
    refs[id] = document.getElementById(id);
  });
}

function toggleVerificationRouteFields() {
  if (!refs.adapterConfigBlock || !refs.verifyRoute) {
    return;
  }

  refs.adapterConfigBlock.classList.toggle('hidden-block', !isPrivateVerificationRoute(refs.verifyRoute.value));
}

function setBusy(busy) {
  state.busy = busy;
  [refs.runBtn, refs.scanVerifyBtn, refs.verifySummaryBtn].forEach((button) => {
    if (!button) {
      return;
    }
    button.disabled = busy;
  });
}

function addLog(level, message) {
  state.logs.unshift({
    level,
    message,
    time: new Date().toLocaleTimeString('zh-CN', { hour12: false })
  });
  state.logs = state.logs.slice(0, 200);
  renderLogs();
}

function setStatus(title, text) {
  if (refs.statusTitle) {
    refs.statusTitle.textContent = title;
  }
  if (refs.statusText) {
    refs.statusText.textContent = text;
  }
}

function updateProgress(event) {
  const total = event.total || 0;
  const current = event.current || 0;
  refs.progressPhase.textContent = event.phase || '处理中';
  refs.progressCount.textContent = `${current} / ${total}`;
  refs.progressBar.style.width = total ? `${Math.min(100, Math.round((current / total) * 100))}%` : '0%';
}

function getFilteredRecords() {
  const filter = refs.recordFilter.value;
  if (filter === 'duplicate') return state.records.filter((item) => item.duplicateStatus === '重复');
  if (filter === 'identified') return state.records.filter((item) => item.completenessScore >= 50);
  if (filter === 'unidentified') return state.records.filter((item) => item.completenessScore < 50);
  return state.records;
}

function renderSummary() {
  const summary = state.summary || {
    total: 0,
    identified: 0,
    duplicateFiles: 0,
    duplicateGroups: 0,
    verifiedCount: 0
  };
  refs.sumTotal.textContent = summary.total;
  refs.sumIdentified.textContent = summary.identified;
  refs.sumDuplicateFiles.textContent = summary.duplicateFiles;
  refs.sumDuplicateGroups.textContent = summary.duplicateGroups;
  refs.sumVerified.textContent = summary.verifiedCount;
}

function renderTable() {
  const rows = getFilteredRecords().map((record) => {
    const tr = document.createElement('tr');
    tr.className = [
      record.duplicateStatus === '重复' ? 'duplicate' : '',
      record.completenessScore < 50 ? 'warning' : '',
      state.selectedSource === record.sourceFile ? 'active' : ''
    ].filter(Boolean).join(' ');
    tr.innerHTML = `
      <td>${record.sourceName || ''}</td>
      <td>${record.invoiceCode || ''}</td>
      <td>${record.invoiceNumber || ''}</td>
      <td>${record.issueDate || ''}</td>
      <td>${record.amountWithoutTax || ''}</td>
      <td>${record.totalAmount || ''}</td>
      <td>${record.duplicateTag || record.duplicateStatus || ''}</td>
      <td>${record.verificationStatus || '未查验'}</td>
    `;
    tr.addEventListener('click', () => {
      state.selectedSource = record.sourceFile;
      renderTable();
      renderDetail();
    });
    return tr;
  });

  refs.recordTable.innerHTML = '';
  rows.forEach((row) => refs.recordTable.appendChild(row));
}

function badgeClass(record) {
  if (record.verificationStatus === '查验一致') return 'success';
  if (record.duplicateStatus === '重复') return 'duplicate';
  if (record.completenessScore < 50) return 'error';
  return '';
}

function renderDetail() {
  const record = state.records.find((item) => item.sourceFile === state.selectedSource);
  if (!record) {
    refs.detailView.textContent = '选择一条记录查看详情。';
    return;
  }

  refs.detailView.innerHTML = `
    <div class="detail-grid">
      <div class="detail-card"><span>文件</span><strong>${record.sourceName || ''}</strong></div>
      <div class="detail-card"><span>状态</span><span class="badge ${badgeClass(record)}">${record.verificationStatus || record.duplicateStatus || '未查验'}</span></div>
      <div class="detail-card"><span>验真路线</span><strong>${formatVerificationRoute(record.verificationRoute)}</strong></div>
      <div class="detail-card"><span>发票代码</span><strong>${record.invoiceCode || '未识别'}</strong></div>
      <div class="detail-card"><span>发票号码</span><strong>${record.invoiceNumber || '未识别'}</strong></div>
      <div class="detail-card"><span>开票日期</span><strong>${record.issueDate || '未识别'}</strong></div>
      <div class="detail-card"><span>不含税金额</span><strong>${record.amountWithoutTax || '未识别'}</strong></div>
      <div class="detail-card"><span>价税合计</span><strong>${record.totalAmount || '未识别'}</strong></div>
      <div class="detail-card"><span>项目摘要</span><strong>${record.projectName || '未识别'}</strong></div>
      <div class="detail-card"><span>项目大类</span><strong>${record.projectCategory || '未识别'}</strong></div>
      <div class="detail-card"><span>项目明细摘要</span><strong>${record.projectItemsSummary || record.projectName || '未识别'}</strong></div>
      <div class="detail-card"><span>项目数</span><strong>${record.projectItemCount || 0}</strong></div>
      <div class="detail-card"><span>销售方</span><strong>${record.sellerName || '未识别'}</strong></div>
      <div class="detail-card"><span>购买方</span><strong>${record.buyerName || '未识别'}</strong></div>
      <div class="detail-card"><span>查重标记</span><strong>${record.duplicateTag || record.duplicateStatus || '无'}</strong></div>
      <div class="detail-card"><span>重命名结果</span><strong>${record.renamedFile || '尚未生成'}</strong></div>
      <div class="detail-card"><span>提取器</span><strong>${record.extractor || ''}</strong></div>
    </div>
    <div class="detail-wide"><strong>警告</strong>\n${(record.warnings || []).join('\n') || '无'}</div>
    <div class="detail-wide"><strong>文本预览</strong>\n${record.rawTextPreview || '无'}</div>
  `;
}

function renderLogs() {
  if (!refs.logView) {
    return;
  }

  refs.logView.innerHTML = state.logs.map((item) => `
    <div class="log-item ${item.level}">
      <strong>[${item.time}]</strong> ${item.message}
    </div>
  `).join('');
}

function applyResult(result) {
  state.records = result.records || [];
  state.summary = result.summary || null;
  state.outputDir = result.outputDir || refs.outputDir.value;
  state.reportDir = result.reportPaths?.reportDir || result.outputDir || refs.outputDir.value;
  state.summaryExcel = result.reportPaths?.summaryExcel || '';
  const hasSelected = state.records.some((item) => item.sourceFile === state.selectedSource);
  if (!hasSelected) {
    state.selectedSource = state.records[0]?.sourceFile || '';
  }
  renderSummary();
  renderTable();
  renderDetail();
}

async function openExcelSummary() {
  if (!state.summaryExcel) {
    addLog('warn', '当前还没有可打开的 Excel 汇总，请先完成一次扫描或验真。');
    setStatus('未找到 Excel', '请先运行任务，生成发票信息汇总.xlsx。');
    return;
  }

  await getInvoiceApp().openPath(state.summaryExcel);
}

function buildPrivateSystemConfig() {
  return {
    adapterPath: refs.adapterPath.value.trim(),
    systemName: refs.privateSystemName.value.trim(),
    baseUrl: refs.privateBaseUrl.value.trim(),
    loginUrl: refs.privateLoginUrl.value.trim(),
    verifyUrl: refs.privateVerifyUrl.value.trim(),
    username: refs.privateUsername.value.trim(),
    password: refs.privatePassword.value,
    storageStatePath: refs.privateStorageStatePath.value.trim(),
    extraConfig: parseExtraConfigInput(refs.privateExtraConfig.value)
  };
}

function collectConfig() {
  return {
    inputDir: refs.inputDir.value.trim(),
    outputDir: refs.outputDir.value.trim() || guessOutputDir(refs.inputDir.value.trim()),
    recursive: refs.recursive.checked,
    ocr: {
      enabled: refs.ocrEnabled.checked,
      language: 'chi_sim+eng'
    },
    rename: {
      enabled: refs.renameEnabled.checked,
      mode: refs.renameMode.value,
      template: getRenameTemplateValue()
    },
    verification: {
      enabled: refs.verifyEnabled.checked,
      route: refs.verifyRoute.value,
      browser: 'msedge',
      headless: false,
      privateSystem: buildPrivateSystemConfig()
    }
  };
}

function validateVerificationConfig(config, shouldVerify) {
  if (!shouldVerify) {
    return;
  }

  if (isPrivateVerificationRoute(config.verification.route) && !config.verification.privateSystem.adapterPath) {
    throw new Error('已选择“自有税务系统适配器”，请先选择适配器脚本路径。');
  }
}

function showVerifyModal(event) {
  state.currentVerify = event;
  refs.verifyTitle.textContent = `等待税局返回结果 ${event.index}/${event.total}`;
  refs.verifyText.textContent = `已为 ${event.record.sourceName} 预填税局查验页面。请在打开的浏览器中输入验证码并点击“查验”，系统检测到结果后会自动继续到下一张。最长等待 ${Math.round((event.timeoutMs || 600000) / 1000)} 秒。`;
  refs.verifyModal.classList.remove('hidden');
}

function hideVerifyModal() {
  refs.verifyModal.classList.add('hidden');
  state.currentVerify = null;
}

async function runWorkflow(verifyImmediately = false) {
  let config;
  try {
    config = collectConfig();
  } catch (error) {
    addLog('error', error.message || String(error));
    setStatus('参数不正确', error.message || String(error));
    return;
  }

  if (!config.inputDir) {
    addLog('error', '请先选择输入目录。');
    return;
  }

  if (!refs.outputDir.value.trim()) {
    refs.outputDir.value = guessOutputDir(config.inputDir);
    config.outputDir = refs.outputDir.value;
  }

  const shouldVerify = verifyImmediately || refs.verifyEnabled.checked;
  config.verification.enabled = shouldVerify;

  try {
    validateVerificationConfig(config, shouldVerify);
  } catch (error) {
    addLog('error', error.message || String(error));
    setStatus('参数不完整', error.message || String(error));
    return;
  }

  const routeLabel = getVerificationRouteLabel(config.verification.route);
  hideVerifyModal();
  setBusy(true);
  setStatus(
    '处理中',
    shouldVerify
      ? `正在读取文件并提取发票字段，随后按“${routeLabel}”执行验真。`
      : '正在读取文件并提取发票字段。'
  );
  addLog('info', `开始处理目录：${config.inputDir}`);
  if (shouldVerify) {
    addLog('info', `验真路线：${routeLabel}`);
  }

  try {
    const result = await getInvoiceApp().runWorkflow(config);
    applyResult(result);
    setStatus('处理完成', `Excel 与重命名文件已输出到 ${result.reportPaths?.reportDir || result.outputDir}`);
    addLog('info', `处理完成：共 ${result.summary.total} 个文件，识别成功 ${result.summary.identified} 个。`);
    if (result.reportPaths?.summaryExcel) {
      addLog('info', `Excel 汇总已生成：${result.reportPaths.summaryExcel}`);
    }
  } catch (error) {
    addLog('error', error.message || String(error));
    setStatus('处理失败', error.message || String(error));
  } finally {
    setBusy(false);
  }
}

async function verifyExistingSummary() {
  if (!refs.summaryPath.value.trim()) {
    addLog('error', '请先选择 summary.json。');
    return;
  }

  let config;
  try {
    config = collectConfig();
  } catch (error) {
    addLog('error', error.message || String(error));
    setStatus('参数不正确', error.message || String(error));
    return;
  }

  try {
    validateVerificationConfig(config, true);
  } catch (error) {
    addLog('error', error.message || String(error));
    setStatus('参数不完整', error.message || String(error));
    return;
  }

  const routeLabel = getVerificationRouteLabel(config.verification.route);
  hideVerifyModal();
  setBusy(true);
  setStatus('验真处理中', `正在根据现有汇总按“${routeLabel}”重新执行验真。`);
  addLog('info', `验真路线：${routeLabel}`);

  try {
    const result = await getInvoiceApp().verifyFromSummary({
      summaryPath: refs.summaryPath.value.trim(),
      config
    });
    applyResult(result);
    addLog('info', '现有 summary 的人工验真流程已完成。');
    setStatus('验真完成', `Excel 与重命名文件已输出到 ${result.reportPaths?.reportDir || result.outputDir}`);
    if (result.reportPaths?.summaryExcel) {
      addLog('info', `Excel 汇总已生成：${result.reportPaths.summaryExcel}`);
    }
  } catch (error) {
    addLog('error', error.message || String(error));
    setStatus('验真失败', error.message || String(error));
  } finally {
    setBusy(false);
  }
}

async function init() {
  try {
    cacheRefs();
    renderRenameFieldButtons();

    const defaultConfig = await getInvoiceApp().getDefaultConfig();
    state.defaultRenameTemplate = defaultConfig.rename.template || state.defaultRenameTemplate;
    setRefValue('renameTemplatePreset', 'default');
    setRefValue('renameTemplate', state.defaultRenameTemplate);
    state.customRenameTemplate = state.defaultRenameTemplate;
    syncRenameTemplateInput();
    setRefValue('renameMode', defaultConfig.rename.mode);
    setRefValue('verifyRoute', defaultConfig.verification.route || 'official-public');
    setRefValue('adapterPath', defaultConfig.verification.privateSystem?.adapterPath || '');
    setRefValue('privateSystemName', defaultConfig.verification.privateSystem?.systemName || '');
    setRefValue('privateBaseUrl', defaultConfig.verification.privateSystem?.baseUrl || '');
    setRefValue('privateLoginUrl', defaultConfig.verification.privateSystem?.loginUrl || '');
    setRefValue('privateVerifyUrl', defaultConfig.verification.privateSystem?.verifyUrl || '');
    setRefValue('privateUsername', defaultConfig.verification.privateSystem?.username || '');
    setRefValue('privatePassword', defaultConfig.verification.privateSystem?.password || '');
    setRefValue('privateStorageStatePath', defaultConfig.verification.privateSystem?.storageStatePath || '');
    setRefValue('privateExtraConfig', formatJsonInput(defaultConfig.verification.privateSystem?.extraConfig));
    toggleVerificationRouteFields();

    bindEvent('pickInputBtn', 'click', async () => {
      const picked = await getInvoiceApp().pickFolder(refs.inputDir?.value.trim() || '');
      if (picked) {
        refs.inputDir.value = picked;
        if (!refs.outputDir.value.trim()) {
          refs.outputDir.value = guessOutputDir(picked);
        }
      }
    });

    bindEvent('pickOutputBtn', 'click', async () => {
      const picked = await getInvoiceApp().pickFolder(refs.outputDir?.value.trim() || '');
      if (picked && refs.outputDir) refs.outputDir.value = picked;
    });

    bindEvent('pickSummaryBtn', 'click', async () => {
      const picked = await getInvoiceApp().pickSummary(refs.summaryPath?.value.trim() || '');
      if (picked && refs.summaryPath) refs.summaryPath.value = picked;
    });

    bindEvent('pickAdapterBtn', 'click', async () => {
      const picked = await getInvoiceApp().pickAdapter(refs.adapterPath?.value.trim() || '');
      if (picked && refs.adapterPath) refs.adapterPath.value = picked;
    });

    bindEvent('pickStorageBtn', 'click', async () => {
      const picked = await getInvoiceApp().pickStorageState(refs.privateStorageStatePath?.value.trim() || '');
      if (picked && refs.privateStorageStatePath) refs.privateStorageStatePath.value = picked;
    });

    bindEvent('runBtn', 'click', () => runWorkflow(false));
    bindEvent('scanVerifyBtn', 'click', () => runWorkflow(true));
    bindEvent('verifySummaryBtn', 'click', verifyExistingSummary);
    bindEvent('openExcelBtn', 'click', openExcelSummary);
    bindEvent('renameTemplatePreset', 'change', () => {
      if (!isCustomRenameTemplate() && refs.renameTemplate) {
        state.customRenameTemplate = refs.renameTemplate.value.trim() || state.customRenameTemplate;
      }
      syncRenameTemplateInput();
    });
    bindEvent('renameTemplate', 'input', () => {
      if (isCustomRenameTemplate() && refs.renameTemplate) {
        state.customRenameTemplate = refs.renameTemplate.value;
      }
    });
    bindEvent('verifyRoute', 'change', toggleVerificationRouteFields);
    bindEvent('openOutputBtn', 'click', async () => {
      const target = state.reportDir || state.outputDir || refs.outputDir?.value.trim() || '';
      if (target) await getInvoiceApp().openPath(target);
    });
    bindEvent('recordFilter', 'change', renderTable);
    bindEvent('openVerifyShotBtn', 'click', async () => {
      if (state.currentVerify?.beforePath) {
        await getInvoiceApp().openPath(state.currentVerify.beforePath);
      }
    });

    getInvoiceApp().onWorkflowEvent((event) => {
    if (event.type === 'progress') {
      updateProgress(event);
      if (event.phase === 'extract' && event.filePath) {
        setStatus('正在提取', `处理中：${event.filePath}`);
      }
      if (event.phase === 'verify-prefill') {
        setStatus('等待人工验真', `已预填 ${event.record.sourceName}，请在税局页面输入验证码并点击查验。`);
      }
      if (event.phase === 'verify-waiting' && event.record) {
        const seconds = Math.floor((event.elapsedMs || 0) / 1000);
        const hint = event.captchaFilled ? '已检测到验证码输入，等待税局结果。' : '等待你在税局页面输入验证码并点击查验。';
        setStatus('等待税局返回结果', `${event.record.sourceName}：${hint} 已等待 ${seconds} 秒。`);
      }
      if (event.phase === 'verify-complete' && event.record) {
        hideVerifyModal();
        addLog('info', `${event.record.sourceName}：验真完成，状态为 ${event.record.verificationStatus || '待人工复核'}。`);
      }
      if (event.phase === 'verify-timeout' && event.record) {
        hideVerifyModal();
        addLog('warn', `${event.record.sourceName}：等待税局结果超时，已标记为“等待结果超时”。`);
      }
      if (event.phase === 'private-verify-start' && event.record) {
        setStatus('自有税务系统验真', `正在处理 ${event.record.sourceName}（${event.current}/${event.total}）。`);
      }
      if (event.phase === 'private-verify-complete' && event.record) {
        addLog('info', `${event.record.sourceName}：私有系统验真完成，状态为 ${event.record.verificationStatus || '待人工复核'}。`);
      }
      return;
    }

    if (event.type === 'log') {
      addLog(event.level || 'info', event.message);
      return;
    }

    if (event.type === 'verify-awaiting') {
      showVerifyModal(event);
      return;
    }

    if (event.type === 'complete') {
      applyResult(event.payload);
      return;
    }
    });

    renderSummary();
    renderTable();
    renderDetail();
    renderLogs();
  } catch (error) {
    reportGuiError('界面初始化失败', error);
  }
}

init();
