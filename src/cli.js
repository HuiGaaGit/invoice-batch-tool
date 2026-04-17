#!/usr/bin/env node
const fs = require('fs/promises');
const path = require('path');
const { deepMerge, parseCliArgs, readJson } = require('./lib/common');
const { DEFAULT_CONFIG, mergeRuntimeConfig, runWorkflow, verifyFromSummary } = require('./workflow');

async function loadConfig(flags) {
  const configPath = flags.config
    ? path.resolve(flags.config)
    : path.resolve(process.cwd(), 'invoice-tool.config.json');

  let fileConfig = {};
  try {
    fileConfig = await readJson(configPath);
  } catch {
    fileConfig = {};
  }

  const cliConfig = {
    inputDir: flags.input,
    outputDir: flags.output,
    recursive: flags.recursive ? flags.recursive !== 'false' : undefined,
    rename: {
      enabled: flags['rename-enabled'] ? flags['rename-enabled'] !== 'false' : undefined,
      mode: flags['rename-mode'],
      template: flags.template
    },
    ocr: {
      enabled: flags.ocr ? flags.ocr !== 'false' : undefined,
      language: flags['ocr-language']
    },
    verification: {
      enabled: flags.verify ? flags.verify !== 'false' : undefined,
      route: flags['verify-route'],
      browser: flags.browser,
      headless: flags.headless ? flags.headless !== 'false' : undefined,
      privateSystem: {
        adapterPath: flags['adapter-path']
      }
    }
  };

  const merged = deepMerge(DEFAULT_CONFIG, fileConfig);
  return mergeRuntimeConfig(deepMerge(merged, cliConfig));
}

function formatResult(result) {
  return {
    outputDir: result.outputDir,
    reportDir: result.reportPaths?.reportDir || result.outputDir,
    total: result.summary.total,
    identified: result.summary.identified,
    duplicateFiles: result.summary.duplicateFiles,
    duplicateGroups: result.summary.duplicateGroups,
    verifiedCount: result.summary.verifiedCount,
    summaryJson: result.reportPaths?.summaryJson || path.join(result.outputDir, 'summary.json'),
    summaryMarkdown: result.reportPaths?.summaryMarkdown || path.join(result.outputDir, 'summary.md'),
    summaryExcel: result.reportPaths?.summaryExcel || ''
  };
}

async function main() {
  const { command, flags } = parseCliArgs(process.argv.slice(2));
  const config = await loadConfig(flags);

  if (command === 'verify') {
    const summaryPath = path.resolve(flags.summary || path.join(config.outputDir, 'summary.json'));
    const result = await verifyFromSummary(summaryPath, config);
    console.log(JSON.stringify(formatResult(result), null, 2));
    return;
  }

  if (command === 'scan') {
    config.verification.enabled = false;
  }

  const result = await runWorkflow(config, {
    onLog(event) {
      if (event.level === 'error' || event.level === 'warn') {
        console.error(event.message);
      }
    }
  });

  console.log(JSON.stringify(formatResult(result), null, 2));
}

main().catch(async (error) => {
  console.error(error.stack || error.message || String(error));
  process.exitCode = 1;
  try {
    await fs.writeFile(path.resolve('last-error.log'), error.stack || String(error), 'utf8');
  } catch {
    // Ignore error logging failures.
  }
});
