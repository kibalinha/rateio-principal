/**
 * Relatório de qualidade da imagem do medidor capturada para OCR.
 */
export interface ImageQualityReport {
  brightness: number;       // 0 a 255 (média de luminosidade)
  contrast: number;         // 0 a 128 (desvio padrão)
  sharpness?: number;       // Variância do Laplaciano na região central (quanto maior, mais nítida)
  isTooDark: boolean;       // < 45
  isTooBright: boolean;     // > 215 (reflexo excessivo no vidro)
  isLowContrast: boolean;   // < 22 (imagem desbotada/embaçada)
  isBlurry?: boolean;       // sharpness < 18 (foto tremida ou fora de foco)
  qualityScore: 'good' | 'warning' | 'poor';
  warningMessage?: string;
}

/**
 * Calcula a nitidez (variância do operador Laplaciano) na região central da imagem
 * onde fica o visor do medidor. Valores < 18 indicam foto borrada/fora de foco.
 */
export function computeLaplacianSharpness(
  rgbaData: Uint8ClampedArray | number[],
  width: number,
  height: number
): number {
  if (width < 6 || height < 6 || rgbaData.length < width * height * 4) return 100;

  const lumaAt = (x: number, y: number) => {
    const idx = (y * width + x) * 4;
    return 0.299 * rgbaData[idx] + 0.587 * rgbaData[idx + 1] + 0.114 * rgbaData[idx + 2];
  };

  // Analisa os 60% centrais (onde fica o mostrador do medidor) com passo 2 para rapidez
  const xStart = Math.max(1, Math.floor(width * 0.2));
  const xEnd = Math.min(width - 2, Math.floor(width * 0.8));
  const yStart = Math.max(1, Math.floor(height * 0.2));
  const yEnd = Math.min(height - 2, Math.floor(height * 0.8));

  let sumSq = 0;
  let count = 0;
  const step = Math.max(1, Math.floor(Math.min(width, height) / 120));

  for (let y = yStart; y <= yEnd; y += step) {
    for (let x = xStart; x <= xEnd; x += step) {
      const lap =
        4 * lumaAt(x, y) -
        lumaAt(x - 1, y) -
        lumaAt(x + 1, y) -
        lumaAt(x, y - 1) -
        lumaAt(x, y + 1);
      sumSq += lap * lap;
      count++;
    }
  }

  if (count === 0) return 100;
  return Math.round(Math.sqrt(sumSq / count) * 10) / 10;
}

/**
 * Analisa os pixels RGBA para determinar iluminação, contraste e nitidez (foco).
 */
export function analyzeRgbaQuality(
  rgbaData: Uint8ClampedArray | number[],
  width?: number,
  height?: number
): ImageQualityReport {
  const pixelCount = Math.floor(rgbaData.length / 4);
  if (pixelCount === 0) {
    return {
      brightness: 128,
      contrast: 50,
      isTooDark: false,
      isTooBright: false,
      isLowContrast: false,
      qualityScore: 'good'
    };
  }

  let totalLuma = 0;
  // Amostragem em passos para rapidez em imagens grandes
  const step = Math.max(1, Math.floor(pixelCount / 10000));
  let samples = 0;

  for (let i = 0; i < rgbaData.length; i += 4 * step) {
    const r = rgbaData[i];
    const g = rgbaData[i + 1];
    const b = rgbaData[i + 2];
    // Fórmula ITU-R BT.601
    const luma = 0.299 * r + 0.587 * g + 0.114 * b;
    totalLuma += luma;
    samples++;
  }

  const brightness = Math.round(totalLuma / samples);

  let varianceSum = 0;
  for (let i = 0; i < rgbaData.length; i += 4 * step) {
    const r = rgbaData[i];
    const g = rgbaData[i + 1];
    const b = rgbaData[i + 2];
    const luma = 0.299 * r + 0.587 * g + 0.114 * b;
    varianceSum += (luma - brightness) * (luma - brightness);
  }

  const contrast = Math.round(Math.sqrt(varianceSum / samples));

  const isTooDark = brightness < 45;
  const isTooBright = brightness > 215;
  const isLowContrast = contrast < 22;
  const sharpness = width && height ? computeLaplacianSharpness(rgbaData, width, height) : undefined;
  const isBlurry = sharpness !== undefined ? sharpness < 18 : false;

  let qualityScore: 'good' | 'warning' | 'poor' = 'good';
  let warningMessage: string | undefined;

  if (isTooDark) {
    qualityScore = 'poor';
    warningMessage = '🔦 Foto muito escura: acenda a lanterna ou melhore a luz sobre o visor.';
  } else if (isBlurry) {
    qualityScore = sharpness! < 10 ? 'poor' : 'warning';
    warningMessage = '📷 Foto sem foco/borrada: firme o celular e toque na tela para focar nos números.';
  } else if (isTooBright) {
    qualityScore = 'warning';
    warningMessage = '☀️ Reflexo forte no visor: incline levemente a câmera para evitar o reflexo do vidro.';
  } else if (isLowContrast) {
    qualityScore = 'warning';
    warningMessage = '🔍 Baixo contraste: aproxime a câmera para focar nos números.';
  }

  return {
    brightness,
    contrast,
    ...(sharpness !== undefined ? { sharpness } : {}),
    isTooDark,
    isTooBright,
    isLowContrast,
    isBlurry,
    qualityScore,
    warningMessage
  };
}

/**
 * Aplica ajuste de contraste e nitidez simples no array RGBA para realçar dígitos do medidor.
 * Realiza histogram stretching moderado (clip 2% a 98%).
 */
export function enhanceRgbaForOcr(rgbaData: Uint8ClampedArray): void {
  let min = 255;
  let max = 0;
  const len = rgbaData.length;

  for (let i = 0; i < len; i += 4) {
    const luma = 0.299 * rgbaData[i] + 0.587 * rgbaData[i + 1] + 0.114 * rgbaData[i + 2];
    if (luma < min) min = luma;
    if (luma > max) max = luma;
  }

  // Se a faixa dinâmica já é ampla, não altera
  if (max - min < 30 || (min <= 15 && max >= 240)) return;

  const range = max - min || 1;
  const factor = 255 / range;

  for (let i = 0; i < len; i += 4) {
    rgbaData[i] = Math.min(255, Math.max(0, (rgbaData[i] - min) * factor));
    rgbaData[i + 1] = Math.min(255, Math.max(0, (rgbaData[i + 1] - min) * factor));
    rgbaData[i + 2] = Math.min(255, Math.max(0, (rgbaData[i + 2] - min) * factor));
  }
}

/**
 * Carrega a imagem base64 em canvas leve (max 480px), avalia qualidade de iluminação/reflexo
 * com proteção estrita de timeout (800ms) para nunca travar em navegadores móveis.
 */
export function analyzeAndEnhanceBase64Image(dataUrl: string): Promise<{ enhancedDataUrl: string; quality: ImageQualityReport }> {
  return new Promise((resolve) => {
    const fallbackQuality: ImageQualityReport = {
      brightness: 128,
      contrast: 50,
      isTooDark: false,
      isTooBright: false,
      isLowContrast: false,
      qualityScore: 'good'
    };

    if (typeof window === 'undefined' || typeof Image === 'undefined' || !dataUrl) {
      return resolve({ enhancedDataUrl: dataUrl, quality: fallbackQuality });
    }

    // Timeout de segurança estrito: no mobile nunca pode travar o fluxo
    let finished = false;
    const img = new Image();
    let canvas: HTMLCanvasElement | null = null;

    const releaseMemory = () => {
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
        canvas = null;
      }
      img.onload = null;
      img.onerror = null;
      img.src = '';
    };

    const safeResolve = (result: { enhancedDataUrl: string; quality: ImageQualityReport }) => {
      if (!finished) {
        finished = true;
        clearTimeout(timeout);
        releaseMemory();
        resolve(result);
      }
    };

    const timeout = setTimeout(() => {
      safeResolve({ enhancedDataUrl: dataUrl, quality: fallbackQuality });
    }, 900);

    img.onload = () => {
      if (finished) return;
      try {
        // Usa canvas leve de no máximo 480px para análise instantânea sem sobrecarregar a GPU/CPU do celular
        const maxThumb = 480;
        let w = img.width || 400;
        let h = img.height || 400;
        if (w > maxThumb || h > maxThumb) {
          if (w > h) {
            h = Math.max(1, Math.round((h * maxThumb) / w));
            w = maxThumb;
          } else {
            w = Math.max(1, Math.round((w * maxThumb) / h));
            h = maxThumb;
          }
        }

        canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          return safeResolve({ enhancedDataUrl: dataUrl, quality: fallbackQuality });
        }

        ctx.drawImage(img, 0, 0, w, h);
        const imgData = ctx.getImageData(0, 0, w, h);
        const quality = analyzeRgbaQuality(imgData.data, w, h);

        // Avaliação de qualidade e reflexo concluída no thumbnail leve
        // A foto entregue ao OCR permanece na resolução 1200px íntegra para máxima acurácia dos números
        safeResolve({ enhancedDataUrl: dataUrl, quality });
      } catch {
        safeResolve({ enhancedDataUrl: dataUrl, quality: fallbackQuality });
      }
    };

    img.onerror = () => {
      safeResolve({ enhancedDataUrl: dataUrl, quality: fallbackQuality });
    };

    img.src = dataUrl;
  });
}

/**
 * Prepara uma cópia compacta da imagem exclusivamente para envio ao OCR (reduz tokens de visão
 * em ~55% mantendo dígitos legíveis) e aplica realce de contraste quando a foto está opaca/escura.
 * A foto original em alta resolução permanece preservada no IndexedDB/Supabase.
 */
export function prepareOcrPayloadImage(
  dataUrl: string,
  options?: { maxDimension?: number; quality?: number; enhanceContrast?: boolean; stripWatermarkBar?: boolean }
): Promise<string> {
  const maxDim = options?.maxDimension ?? 768;
  const quality = options?.quality ?? 0.78;
  const shouldEnhance = options?.enhanceContrast ?? true;
  const stripWatermarkBar = options?.stripWatermarkBar ?? true;

  return new Promise((resolve) => {
    if (typeof window === 'undefined' || typeof Image === 'undefined' || !dataUrl || !dataUrl.startsWith('data:image/')) {
      return resolve(dataUrl);
    }

    let finished = false;
    const img = new Image();
    let canvas: HTMLCanvasElement | null = null;

    const releaseMemory = () => {
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
        canvas = null;
      }
      img.onload = null;
      img.onerror = null;
      img.src = '';
    };

    const safeResolve = (out: string) => {
      if (!finished) {
        finished = true;
        clearTimeout(timeout);
        releaseMemory();
        resolve(out);
      }
    };

    const timeout = setTimeout(() => safeResolve(dataUrl), 900);

    img.onload = () => {
      if (finished) return;
      try {
        const srcW = img.width || maxDim;
        const rawSrcH = img.height || maxDim;
        // Remove a faixa inferior da marca d'água (ShopRateio • LUC • ...) só na cópia enviada à IA
        const barH = stripWatermarkBar && rawSrcH > 200 ? Math.max(28, Math.round(rawSrcH * 0.045)) : 0;
        const srcH = Math.max(64, rawSrcH - barH);

        let w = srcW;
        let h = srcH;
        if (w > maxDim || h > maxDim) {
          if (w > h) {
            h = Math.max(1, Math.round((h * maxDim) / w));
            w = maxDim;
          } else {
            w = Math.max(1, Math.round((w * maxDim) / h));
            h = maxDim;
          }
        }

        canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return safeResolve(dataUrl);

        ctx.drawImage(img, 0, 0, srcW, srcH, 0, 0, w, h);
        if (shouldEnhance) {
          const imgData = ctx.getImageData(0, 0, w, h);
          const q = analyzeRgbaQuality(imgData.data);
          if (q.isLowContrast || q.isTooDark) {
            enhanceRgbaForOcr(imgData.data);
            ctx.putImageData(imgData, 0, 0);
          }
        }

        const out = canvas.toDataURL('image/jpeg', quality);
        safeResolve(out && out.length > 32 ? out : dataUrl);
      } catch {
        safeResolve(dataUrl);
      }
    };

    img.onerror = () => safeResolve(dataUrl);
    img.src = dataUrl;
  });
}

export interface NormalizedCropRect {
  xPct: number; // 0..100
  yPct: number; // 0..100
  wPct: number; // 10..100
  hPct: number; // 10..100
}

/**
 * Recorta uma região específica da foto do medidor (apenas a janela dos dígitos)
 * para enviar ao OCR sem ruído externo (números de série, ponteiros, etiquetas).
 */
export function cropImageRegion(
  imageSrc: string,
  rect: NormalizedCropRect,
  quality: number = 0.85
): Promise<string> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || typeof Image === 'undefined' || !imageSrc) {
      return resolve(imageSrc);
    }

    let finished = false;
    const img = new Image();
    if (imageSrc.startsWith('http://') || imageSrc.startsWith('https://')) {
      img.crossOrigin = 'anonymous';
    }
    let canvas: HTMLCanvasElement | null = null;

    const releaseMemory = () => {
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
        canvas = null;
      }
      img.onload = null;
      img.onerror = null;
      img.src = '';
    };

    const safeResolve = (out: string) => {
      if (!finished) {
        finished = true;
        clearTimeout(timeout);
        releaseMemory();
        resolve(out);
      }
    };

    const timeout = setTimeout(() => safeResolve(imageSrc), 2500);

    img.onload = () => {
      if (finished) return;
      try {
        const iw = img.naturalWidth || img.width;
        const ih = img.naturalHeight || img.height;
        if (!iw || !ih) return safeResolve(imageSrc);

        const xPct = Math.min(90, Math.max(0, rect.xPct));
        const yPct = Math.min(90, Math.max(0, rect.yPct));
        const wPct = Math.min(100 - xPct, Math.max(10, rect.wPct));
        const hPct = Math.min(100 - yPct, Math.max(10, rect.hPct));

        const sx = Math.round((xPct / 100) * iw);
        const sy = Math.round((yPct / 100) * ih);
        const sw = Math.max(32, Math.round((wPct / 100) * iw));
        const sh = Math.max(32, Math.round((hPct / 100) * ih));

        const maxOut = 768;
        let outW = sw;
        let outH = sh;
        if (outW > maxOut || outH > maxOut) {
          if (outW > outH) {
            outH = Math.max(1, Math.round((outH * maxOut) / outW));
            outW = maxOut;
          } else {
            outW = Math.max(1, Math.round((outW * maxOut) / outH));
            outH = maxOut;
          }
        }

        canvas = document.createElement('canvas');
        canvas.width = outW;
        canvas.height = outH;
        const ctx = canvas.getContext('2d');
        if (!ctx) return safeResolve(imageSrc);

        ctx.drawImage(img, sx, sy, sw, sh, 0, 0, outW, outH);
        const out = canvas.toDataURL('image/jpeg', quality);
        safeResolve(out && out.length > 32 ? out : imageSrc);
      } catch {
        safeResolve(imageSrc);
      }
    };

    img.onerror = () => safeResolve(imageSrc);
    img.src = imageSrc;
  });
}
