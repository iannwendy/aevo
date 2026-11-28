'use client';

import { useEffect, memo } from 'react';
import Link from 'next/link';
import { Upload, X } from 'lucide-react';
import { FALLBACK_PRODUCT_IMAGE, formatPrice, handleImageError } from '../../lib/utils';
import { useI18n } from '../../lib/i18n';

const VisualSearchModal = memo(function VisualSearchModal({
  onClose,
  onFileUpload,
  onRunSample,
  onApplyDetectedCategory,
  imageSearching,
  imagePreviewUrl,
  imageSearchResult,
}) {
  const { t, catName } = useI18n();

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-obsidian/60 backdrop-blur-xs animate-fade-in"
      data-testid="image-search-modal"
      role="dialog"
      aria-modal="true"
      aria-label={t('ai.imageSearchTitle')}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl max-h-[88vh] overflow-y-auto overscroll-contain rounded-2xl bg-surface border border-border p-6 shadow-xl space-y-5 animate-scale-in"
      >
        <div className="flex items-start justify-between gap-4 pb-4 border-b border-border">
          <div>
            <h2 className="text-h3 text-ink">{t('ai.imageSearchTitle')}</h2>
            <p className="text-caption text-secondary mt-1">
              {t('ai.imageSearchSubtitle')}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            data-testid="image-search-close"
            aria-label="Close visual search"
            className="p-2 rounded-lg text-secondary hover:text-ink hover:bg-canvas transition-colors"
          >
            <X size={18} />
          </button>
        </div>

        {/* File Upload Dropzone */}
        <div>
          <label
            htmlFor="image-search-file-input"
            className="flex flex-col items-center justify-center p-6 rounded-2xl border-2 border-dashed border-border bg-canvas hover:border-ink/40 cursor-pointer transition-colors text-center"
          >
            <Upload size={22} className="text-secondary mb-2" />
            <span className="text-small font-medium text-ink">
              {t('ai.uploadDropzoneTitle')}
            </span>
            <span className="text-caption text-secondary mt-1">
              {t('ai.uploadDropzoneHint')}
            </span>
            <input
              id="image-search-file-input"
              type="file"
              accept="image/*"
              onChange={onFileUpload}
              data-testid="image-search-file-input"
              className="sr-only"
            />
          </label>

          {/* Sample Quick Presets */}
          <div className="flex flex-wrap items-center gap-2 mt-3">
            <button
              type="button"
              data-testid="image-search-sample-laptops"
              onClick={() =>
                onRunSample({
                  fileName: 'macbook-pro-m3-laptop.png',
                  categoryHint: 'laptops',
                  queryHint: 'laptop macbook',
                  previewUrl:
                    'https://images.unsplash.com/photo-1517336714731-489689fd1d8a?auto=format&fit=crop&w=600&q=80',
                })
              }
              className="px-3 py-1.5 rounded-xl bg-canvas border border-border text-caption text-ink hover:border-ink transition-colors"
            >
              {t('ai.sampleLaptop')}
            </button>
            <button
              type="button"
              data-testid="image-search-sample-monitors"
              onClick={() =>
                onRunSample({
                  fileName: 'ultrawide-4k-oled-monitor.png',
                  categoryHint: 'monitors',
                  queryHint: 'monitor oled 4k',
                  previewUrl:
                    'https://images.unsplash.com/photo-1527443224154-c4a3942d3acf?auto=format&fit=crop&w=600&q=80',
                })
              }
              className="px-3 py-1.5 rounded-xl bg-canvas border border-border text-caption text-ink hover:border-ink transition-colors"
            >
              {t('ai.sampleMonitor')}
            </button>
            <button
              type="button"
              data-testid="image-search-sample-components"
              onClick={() =>
                onRunSample({
                  fileName: 'nvidia-rtx-4080-gpu-card.png',
                  categoryHint: 'components',
                  queryHint: 'rtx gpu graphics',
                  previewUrl:
                    'https://images.unsplash.com/photo-1591488320449-011701bb6704?auto=format&fit=crop&w=600&q=80',
                })
              }
              className="px-3 py-1.5 rounded-xl bg-canvas border border-border text-caption text-ink hover:border-ink transition-colors"
            >
              {t('ai.sampleGpu')}
            </button>
          </div>
        </div>

        {imageSearching && (
          <div
            data-testid="image-search-loading"
            className="p-4 rounded-xl bg-canvas border border-border text-small text-secondary text-center animate-pulse"
          >
            {t('ai.analyzingImage')}
          </div>
        )}

        {imageSearchResult && !imageSearching && (
          <div data-testid="image-search-analysis" className="space-y-4">
            <div className="p-4 rounded-xl bg-canvas border border-border flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-3.5">
                {imagePreviewUrl && (
                  <img
                    src={imagePreviewUrl}
                    alt="Uploaded preview"
                    onError={handleImageError}
                    className="w-14 h-14 rounded-xl object-cover border border-border bg-surface shrink-0"
                  />
                )}
                <div>
                  <div className="text-caption text-secondary">
                    {t('ai.detectedCategoryLabel')}{' '}
                    <strong
                      data-testid="image-search-detected-category"
                      className="text-ink font-medium"
                    >
                      {catName(imageSearchResult.detectedCategory)}
                    </strong>
                  </div>
                  <div className="text-caption text-secondary mt-0.5">
                    {t('ai.visualConfidenceLabel')}{' '}
                    <span className="font-mono text-ink">
                      {Math.round((imageSearchResult.confidence || 0.9) * 100)}%
                    </span>
                  </div>
                  {Array.isArray(imageSearchResult.visualLabels) && (
                    <div className="flex flex-wrap gap-1.5 mt-2">
                      {imageSearchResult.visualLabels.slice(0, 3).map((lbl) => (
                        <span
                          key={lbl}
                          className="px-2 py-0.5 rounded-full bg-surface border border-border text-[10px] font-mono text-secondary"
                        >
                          {lbl}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <button
                type="button"
                data-testid="image-search-apply-filter"
                onClick={() => onApplyDetectedCategory(imageSearchResult.detectedCategory || '')}
                className="px-4 h-10 rounded-xl bg-primary text-primary-foreground text-caption font-medium shrink-0 hover:bg-primary/90 transition-colors"
              >
                {t('ai.applyVisualFilterBtn')}
              </button>
            </div>

            {/* Matched Visual Products */}
            <div
              data-testid="image-search-results"
              className="grid grid-cols-1 sm:grid-cols-2 gap-3"
            >
              {(imageSearchResult.products || []).slice(0, 4).map((prod) => (
                <Link
                  key={prod.id}
                  href={`/products/${prod.slug}`}
                  data-testid="image-search-result-card"
                  onClick={onClose}
                  className="flex items-center gap-3 p-3 rounded-xl bg-canvas border border-border hover:border-ink/40 transition-colors group"
                >
                  <img
                    src={prod.image || FALLBACK_PRODUCT_IMAGE}
                    alt={prod.name}
                    onError={handleImageError}
                    className="w-14 h-14 rounded-lg object-contain bg-surface p-1.5 shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-small font-medium text-ink truncate group-hover:underline">
                      {prod.name}
                    </div>
                    <div className="text-caption text-secondary">
                      {prod.brand} · {formatPrice(prod.price)}
                    </div>
                    {prod.similarityScore && (
                      <div className="text-[10px] font-mono text-secondary mt-0.5">
                        Match: {Math.round(prod.similarityScore * 100)}%
                      </div>
                    )}
                  </div>
                </Link>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
});

export default VisualSearchModal;
