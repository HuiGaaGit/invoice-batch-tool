const fs = require('fs');
const path = require('path');
const { createRequire } = require('module');

function getSkillEntry(customSkillPath) {
  if (customSkillPath) {
    return customSkillPath;
  }

  const home = process.env.USERPROFILE || process.env.HOME || '';
  return path.join(home, '.codex', 'skills', 'pdf-text-extractor', 'index.js');
}

async function tryExtractViaInstalledSkill(pdfPath, options = {}) {
  const skillEntry = getSkillEntry(options.skillPath);

  if (!fs.existsSync(skillEntry)) {
    throw new Error(`未找到 pdf-text-extractor 技能入口: ${skillEntry}`);
  }

  const skillRequire = createRequire(skillEntry);
  const skill = skillRequire(skillEntry);
  const originalReadFileSync = fs.readFileSync;

  try {
    fs.readFileSync = function patchedReadFileSync(...args) {
      const output = originalReadFileSync.apply(this, args);
      const target = String(args[0] || '').toLowerCase();
      if (target.endsWith('.pdf') && Buffer.isBuffer(output)) {
        return new Uint8Array(output);
      }
      return output;
    };

    const result = await skill.extractText({
      pdfPath,
      options: { ocr: Boolean(options.ocr) }
    });
    return normalizeSkillResult(result);
  } finally {
    fs.readFileSync = originalReadFileSync;
  }
}

function normalizeSkillResult(result) {
  const wordCount = typeof result.wordCount === 'object'
    ? result.wordCount.wordCount || 0
    : result.wordCount || 0;

  return {
    text: result.text || '',
    pages: result.pages || 0,
    wordCount,
    charCount: result.charCount || (result.text || '').length,
    method: result.method || 'text',
    metadata: result.metadata || {},
    extractor: 'pdf-text-extractor'
  };
}

async function extractViaLocalPdfJs(pdfPath) {
  const pdfjs = require('pdfjs-dist/legacy/build/pdf.js');
  const data = new Uint8Array(fs.readFileSync(pdfPath));
  const loadingTask = pdfjs.getDocument({
    data,
    disableWorker: true,
    isEvalSupported: false
  });
  const pdf = await loadingTask.promise;
  const pages = [];

  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
    const page = await pdf.getPage(pageNumber);
    const textContent = await page.getTextContent();
    const pageText = textContent.items
      .map((item) => item.str)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    pages.push(pageText);
  }

  const text = pages.join('\n');
  const words = text.split(/\s+/).filter(Boolean);

  return {
    text,
    pages: pdf.numPages,
    wordCount: words.length,
    charCount: text.length,
    method: 'text',
    metadata: {},
    extractor: 'pdfjs-dist-fallback'
  };
}

async function extractPdfText(pdfPath, options = {}) {
  const warnings = [];

  try {
    const result = await tryExtractViaInstalledSkill(pdfPath, options);
    if (!result.text.trim()) {
      warnings.push('pdf-text-extractor 返回空文本，已改用本地 pdfjs-dist 回退。');
      throw new Error('empty text');
    }
    return { ...result, warnings };
  } catch (error) {
    warnings.push(`技能调用失败，已回退到本地解析: ${error.message}`);
    const fallback = await extractViaLocalPdfJs(pdfPath);
    return { ...fallback, warnings };
  }
}

module.exports = {
  extractPdfText
};
