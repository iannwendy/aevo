'use client';

import { memo } from 'react';

/**
 * Structured GPU-composited ProductCard skeleton matching real ProductCard geometry
 * so loading -> loaded transitions produce zero Cumulative Layout Shift (CLS = 0).
 */
function ProductSkeleton({
  count = 4,
  columnsClass = 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6',
}) {
  const items = Array.from({ length: count }, (_, idx) => idx);

  return (
    <div className={columnsClass} aria-hidden="true" data-testid="product-skeleton-grid">
      {items.map((idx) => (
        <div
          key={idx}
          className="bg-surface border border-border rounded-2xl overflow-hidden flex flex-col justify-between"
        >
          <div>
            <div className="aspect-[4/3] aevo-skeleton-shimmer border-b border-border/50" />
            <div className="p-5 pb-3 space-y-2.5">
              <div className="h-3 w-24 rounded-md aevo-skeleton-shimmer" />
              <div className="h-5 w-4/5 rounded-lg aevo-skeleton-shimmer" />
              <div className="space-y-1.5 pt-1">
                <div className="h-3 w-full rounded-md aevo-skeleton-shimmer" />
                <div className="h-3 w-2/3 rounded-md aevo-skeleton-shimmer" />
              </div>
            </div>
          </div>
          <div className="px-5 pb-5 pt-3 border-t border-border/60 flex items-center justify-between">
            <div className="space-y-1.5">
              <div className="h-4 w-28 rounded-md aevo-skeleton-shimmer" />
              <div className="h-2.5 w-16 rounded-md aevo-skeleton-shimmer" />
            </div>
            <div className="h-4 w-12 rounded-md aevo-skeleton-shimmer" />
          </div>
        </div>
      ))}
    </div>
  );
}

export default memo(ProductSkeleton);
