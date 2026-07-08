/**
 * browser_take_screenshot filter.
 *
 * The LLM tokenizes images by dimensions, not by file size. So the win
 * here is *downscaling*, not format conversion. We downscale to a
 * configured long-edge (default 1024px) and re-encode.
 *
 * Format matters only for humans looking at saved artifacts. WebP-lossy
 * is the best "small on disk while readable" default; PNG is safer for
 * pixel-diff use cases.
 *
 * Fallback pattern: if sharp fails, return the raw image unchanged.
 * Never let a filter bug make the tool unusable.
 */

import sharp from 'sharp';
import type { Filter, ToolContent } from '../types.js';
import type { ScreenshotFilterConfig } from '../config.js';

const DEFAULTS: Required<
  Omit<ScreenshotFilterConfig, 'enabled' | 'minTriggerBytes'>
> & { minTriggerBytes: number } = {
  maxLongEdge: 1024,
  format: 'webp',
  quality: 85,
  minTriggerBytes: 20_000,
};

export function makeScreenshotFilter(cfgIn: ScreenshotFilterConfig): Filter {
  const cfg = { ...DEFAULTS, ...cfgIn };

  return async (content, ctx) => {
    let changed = false;
    let noteParts: string[] = [];

    const out: ToolContent[] = [];
    for (const item of content) {
      if (item.type !== 'image') {
        out.push(item);
        continue;
      }

      const rawBuf = Buffer.from(item.data, 'base64');
      if (rawBuf.length < cfg.minTriggerBytes) {
        // Already small — don't waste CPU on it.
        out.push(item);
        continue;
      }

      try {
        const meta = await sharp(rawBuf).metadata();
        const w = meta.width ?? 0;
        const h = meta.height ?? 0;
        const longEdge = Math.max(w, h);

        // Never upscale.
        const targetLongEdge = Math.min(longEdge, cfg.maxLongEdge);
        const scale = targetLongEdge / longEdge;
        const targetW = Math.round(w * scale);
        const targetH = Math.round(h * scale);

        let pipeline = sharp(rawBuf).resize(targetW, targetH, {
          withoutEnlargement: true,
          fit: 'inside',
        });

        let mime: string;
        switch (cfg.format) {
          case 'png':
            pipeline = pipeline.png({ compressionLevel: 9 });
            mime = 'image/png';
            break;
          case 'jpeg':
            pipeline = pipeline.jpeg({ quality: cfg.quality });
            mime = 'image/jpeg';
            break;
          case 'webp':
          default:
            pipeline = pipeline.webp({ quality: cfg.quality });
            mime = 'image/webp';
            break;
        }

        const outBuf = await pipeline.toBuffer();
        out.push({
          type: 'image',
          data: outBuf.toString('base64'),
          mimeType: mime,
        });

        changed = true;
        noteParts.push(
          `${w}x${h}→${targetW}x${targetH} (${(rawBuf.length / 1024).toFixed(1)}KB→${(outBuf.length / 1024).toFixed(1)}KB)`,
        );
      } catch (err) {
        // Fallback: never break the tool over a filter bug.
        out.push(item);
        noteParts.push(
          `sharp failed: ${err instanceof Error ? err.message : String(err)} — passthrough`,
        );
      }
    }

    return {
      content: out,
      changed,
      note: noteParts.length ? noteParts.join('; ') : undefined,
    };
  };
}
