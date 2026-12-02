'use client';

import { memo } from 'react';
import { Tag, Sparkles, ShieldCheck } from 'lucide-react';
import { formatPrice } from '../../lib/utils';
import { useI18n } from '../../lib/i18n';

export const FREE_SHIPPING_THRESHOLD = 20000000;
export const POINT_VALUE = 1000;

export function computeCheckoutFinancials({
  items = [],
  appliedDiscount = null,
  shippingMethod = 'standard',
  appliedPoints = 0,
}) {
  const subtotal = items.reduce(
    (sum, i) => sum + (i.variant?.price || 0) * i.quantity,
    0
  );
  let discountAmount = 0;
  if (appliedDiscount && subtotal > 0) {
    discountAmount =
      appliedDiscount.discountType === 'percentage'
        ? Math.round(subtotal * (appliedDiscount.discountValue / 100))
        : Math.min(appliedDiscount.discountValue, subtotal);
  }
  const afterDiscount = Math.max(0, subtotal - discountAmount);
  const shippingFee =
    subtotal === 0
      ? 0
      : afterDiscount >= FREE_SHIPPING_THRESHOLD
      ? 0
      : shippingMethod === 'express'
      ? 50000
      : 30000;
  const taxAmount = Math.round(afterDiscount * 0.1);
  const loyaltyDiscount =
    appliedPoints > 0
      ? Math.min(appliedPoints * POINT_VALUE, afterDiscount + shippingFee + taxAmount)
      : 0;
  const totalAmount = Math.max(
    0,
    afterDiscount + shippingFee + taxAmount - loyaltyDiscount
  );
  const estimatedEarnedPoints = Math.floor(totalAmount / 10000);

  return {
    subtotal,
    discountAmount,
    afterDiscount,
    shippingFee,
    taxAmount,
    loyaltyDiscount,
    totalAmount,
    estimatedEarnedPoints,
  };
}

const CheckoutOrderSummary = memo(function CheckoutOrderSummary({
  user,
  loading,
  items,
  subtotal,
  discountAmount,
  appliedDiscount,
  shippingFee,
  taxAmount,
  loyaltyDiscount,
  appliedPoints,
  totalAmount,
  estimatedEarnedPoints,
  discountInput,
  onDiscountInputChange,
  onApplyDiscount,
  validatingDiscount,
  discountFeedback,
  pointsInput,
  onPointsInputChange,
  onApplyPoints,
  pointsFeedback,
  shakeKey,
}) {
  const { t } = useI18n();

  return (
    <aside className="lg:col-span-5" data-testid="checkout-summary">
      <div className="bg-surface border border-border rounded-2xl p-6 sticky top-24 space-y-6">
        <h2 className="text-h3">{t('checkout.orderSummaryTitle')}</h2>

        {/* Items List */}
        {loading ? (
          <div className="h-24 rounded-xl aevo-skeleton-shimmer" />
        ) : items.length === 0 ? (
          <p className="text-small text-secondary">{t('checkout.emptyCartNotice')}</p>
        ) : (
          <div className="space-y-3 max-h-60 overflow-y-auto overscroll-contain pr-1 divide-y divide-border/60">
            {items.map((item) => (
              <div
                key={item.id}
                className="pt-3 first:pt-0 flex items-center justify-between gap-3 text-small"
              >
                <div>
                  <p className="font-medium text-ink">
                    {item.variant?.product?.name}
                  </p>
                  <p className="text-caption text-secondary">
                    {item.variant?.name} × {item.quantity}
                  </p>
                </div>
                <span className="font-mono text-ink shrink-0">
                  {formatPrice((item.variant?.price || 0) * item.quantity)}
                </span>
              </div>
            ))}
          </div>
        )}

        {/* Discount Code Input (5-char alphanumeric) */}
        <div className="pt-4 border-t border-border">
          <label
            htmlFor="checkout-discount-input"
            className="flex items-center gap-1.5 text-caption font-mono uppercase tracking-wider text-secondary mb-2"
          >
            <Tag size={12} />
            <span>{t('checkout.discountCodeLabel')}</span>
          </label>
          <form onSubmit={onApplyDiscount} className="flex gap-2">
            <input
              id="checkout-discount-input"
              type="text"
              maxLength={5}
              value={discountInput}
              onChange={(e) => onDiscountInputChange(e.target.value.toUpperCase())}
              placeholder="e.g., AEV10"
              data-testid="checkout-discount-input"
              className="flex-1 h-10 px-3 rounded-xl border border-border bg-canvas text-small font-mono uppercase text-ink focus-ring"
            />
            <button
              type="submit"
              disabled={validatingDiscount}
              data-testid="checkout-apply-discount"
              className="h-10 px-4 rounded-xl bg-primary text-primary-foreground text-caption font-medium hover:bg-primary/90 btn-interactive"
            >
              {t('checkout.applyBtn')}
            </button>
          </form>
          {discountFeedback && (
            <p
              key={discountFeedback.type === 'error' ? `disc-err-${shakeKey}` : 'disc-ok'}
              data-testid="checkout-discount-feedback"
              className={`mt-2 text-caption ${
                discountFeedback.type === 'success'
                  ? 'text-success animate-slide-up'
                  : 'text-danger animate-error-shake'
              }`}
            >
              {discountFeedback.message}
            </p>
          )}
        </div>

        {/* Loyalty Points Input (100 points = 100,000 VND, unrestricted step="1") */}
        <div className="pt-4 border-t border-border">
          <div className="flex items-center justify-between mb-2">
            <label
              htmlFor="checkout-loyalty-input"
              className="flex items-center gap-1.5 text-caption font-mono uppercase tracking-wider text-secondary"
            >
              <Sparkles size={12} />
              <span>{t('checkout.redeemLoyaltyLabel')}</span>
            </label>
            {user && (
              <span
                data-testid="checkout-available-points"
                className="text-caption font-mono text-sage"
              >
                {t('checkout.availablePts', { points: user.loyaltyPoints || 0 })}
              </span>
            )}
          </div>
          <form onSubmit={onApplyPoints} noValidate className="flex gap-2">
            <input
              id="checkout-loyalty-input"
              type="number"
              min="0"
              step="1"
              value={pointsInput}
              onChange={(e) => onPointsInputChange(e.target.value)}
              placeholder={
                user
                  ? t('checkout.pointsPlaceholderUser')
                  : t('checkout.pointsPlaceholderGuest')
              }
              disabled={!user}
              data-testid="checkout-loyalty-input"
              className="flex-1 h-10 px-3 rounded-xl border border-border bg-canvas text-small font-mono text-ink disabled:opacity-50 focus-ring"
            />
            <button
              type="submit"
              disabled={!user}
              data-testid="checkout-apply-points"
              className="h-10 px-4 rounded-xl border border-border bg-surface hover:bg-canvas text-caption font-medium text-ink disabled:opacity-50 btn-interactive"
            >
              {t('checkout.redeemBtn')}
            </button>
          </form>
          {pointsFeedback && (
            <p
              key={pointsFeedback.type === 'error' ? `pts-err-${shakeKey}` : 'pts-ok'}
              data-testid="checkout-points-feedback"
              className={`mt-2 text-caption ${
                pointsFeedback.type === 'success'
                  ? 'text-success animate-slide-up'
                  : 'text-danger animate-error-shake'
              }`}
            >
              {pointsFeedback.message}
            </p>
          )}
        </div>

        {/* Totals Breakdown */}
        <dl className="pt-4 border-t border-border space-y-2.5 text-small">
          <div className="flex justify-between">
            <dt className="text-secondary">{t('checkout.subtotal')}</dt>
            <dd data-testid="checkout-subtotal" className="font-mono text-ink">
              {formatPrice(subtotal)}
            </dd>
          </div>

          {discountAmount > 0 && (
            <div className="flex justify-between text-success">
              <dt>{t('checkout.discountWithCode', { code: appliedDiscount?.code })}</dt>
              <dd data-testid="checkout-discount-amount" className="font-mono">
                -{formatPrice(discountAmount)}
              </dd>
            </div>
          )}

          <div className="flex justify-between">
            <dt className="text-secondary">{t('checkout.shippingFee')}</dt>
            <dd data-testid="checkout-shipping" className="font-mono text-ink">
              {shippingFee === 0 ? t('checkout.free') : formatPrice(shippingFee)}
            </dd>
          </div>

          <div className="flex justify-between">
            <dt className="text-secondary">{t('checkout.taxVat')}</dt>
            <dd data-testid="checkout-tax" className="font-mono text-ink">
              {formatPrice(taxAmount)}
            </dd>
          </div>

          {loyaltyDiscount > 0 && (
            <div className="flex justify-between text-success">
              <dt>{t('checkout.loyaltyPointsWithCount', { points: appliedPoints })}</dt>
              <dd data-testid="checkout-loyalty-discount" className="font-mono">
                -{formatPrice(loyaltyDiscount)}
              </dd>
            </div>
          )}

          <div className="pt-3 border-t border-border flex items-baseline justify-between">
            <dt className="text-base font-medium text-ink">{t('checkout.total')}</dt>
            <dd
              key={totalAmount}
              data-testid="checkout-total"
              className="inline-block text-2xl font-display font-medium text-ink animate-value-swap"
            >
              {formatPrice(totalAmount)}
            </dd>
          </div>
        </dl>

        <div className="p-3 rounded-xl bg-canvas border border-border text-caption text-secondary flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck size={14} className="text-ink" />
            {t('checkout.pointsEarnedNotice')}
          </span>
          <strong className="font-mono text-ink">+{estimatedEarnedPoints} pts</strong>
        </div>
      </div>
    </aside>
  );
});

export default CheckoutOrderSummary;
