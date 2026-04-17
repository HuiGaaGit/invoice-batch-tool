const fs = require('fs/promises');
const path = require('path');
const {
  ensureDir,
  renderTemplate,
  resolveUniquePath,
  sanitizeFileName
} = require('./common');

function buildFileStem(record, template) {
  const hasDuplicateToken = template.includes('{duplicateTag}') || template.includes('{查重标记}');
  let candidate = sanitizeFileName(renderTemplate(template, record));
  if (!hasDuplicateToken && record.duplicateTag) {
    candidate = sanitizeFileName(`${candidate}_${record.duplicateTag}`);
  }
  return candidate || `invoice_${Date.now()}`;
}

async function applyRename(records, renameConfig, outputDir) {
  if (!renameConfig?.enabled) {
    return records;
  }

  const mode = renameConfig.mode || 'copy';
  const renamedDir = path.join(outputDir, 'renamed');
  await ensureDir(renamedDir);

  for (const record of records) {
    const extension = path.extname(record.sourceFile);
    const stem = buildFileStem(record, renameConfig.template || '{开票日期}_{项目名称}_{发票总价}_{销售方}_{发票号码}');
    const targetPath = await resolveUniquePath(path.join(renamedDir, `${stem}${extension}`));

    if (mode === 'move') {
      await fs.rename(record.sourceFile, targetPath);
      record.renameMode = 'move';
    } else {
      await fs.copyFile(record.sourceFile, targetPath);
      record.renameMode = 'copy';
    }

    record.renamedFile = targetPath;
  }

  return records;
}

module.exports = {
  applyRename
};
