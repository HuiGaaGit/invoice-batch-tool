const Jimp = require('jimp');
const jsQR = require('jsqr');
const { createWorker } = require('tesseract.js');

function decodeQr(image) {
  const { data, width, height } = image.bitmap;
  const qrCode = jsQR(new Uint8ClampedArray(data), width, height);
  return qrCode?.data || '';
}

async function createImageExtractor(options = {}) {
  const config = {
    enabled: options.enabled !== false,
    language: options.language || 'chi_sim+eng'
  };

  let worker = null;

  async function ensureWorker() {
    if (!config.enabled) {
      return null;
    }

    if (!worker) {
      worker = await createWorker(config.language);
    }

    return worker;
  }

  async function extract(filePath) {
    const image = await Jimp.read(filePath);
    const qrText = decodeQr(image);
    const result = {
      text: '',
      qrText,
      confidence: 0,
      extractor: qrText ? 'qr-only' : 'image-ocr'
    };

    if (!config.enabled) {
      return result;
    }

    const activeWorker = await ensureWorker();
    const recognized = await activeWorker.recognize(filePath);
    result.text = recognized.data.text || '';
    result.confidence = recognized.data.confidence || 0;
    result.extractor = qrText ? 'qr+ocr' : 'image-ocr';
    return result;
  }

  async function dispose() {
    if (worker) {
      await worker.terminate();
      worker = null;
    }
  }

  return {
    extract,
    dispose
  };
}

module.exports = {
  createImageExtractor
};
