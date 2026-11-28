'use client';

import { memo } from 'react';
import Link from 'next/link';
import {
  Check,
  ArrowRight,
  ArrowLeft,
  Truck,
  CreditCard,
  UserCheck,
} from 'lucide-react';
import { formatPrice } from '../../lib/utils';
import { useI18n } from '../../lib/i18n';
import VnAddressSelector, { formatVnAddress } from '../address/VnAddressSelector';

const PAYMENT_OPTIONS = [
  {
    value: 'cod',
    titleKey: 'checkout.codTitle',
    descKey: 'checkout.codDesc',
  },
  {
    value: 'bank_transfer',
    titleKey: 'checkout.bankTransferTitle',
    descKey: 'checkout.bankTransferDesc',
  },
  {
    value: 'card',
    titleKey: 'checkout.cardTitle',
    descKey: 'checkout.cardDesc',
  },
  {
    value: 'momo',
    titleKey: 'checkout.momoTitle',
    descKey: 'checkout.momoDesc',
  },
];

const FREE_SHIPPING_THRESHOLD = 20000000;

export const ContactInfoStep = memo(function ContactInfoStep({
  user,
  email,
  fullName,
  phone,
  onEmailChange,
  onFullNameChange,
  onPhoneChange,
  onNext,
}) {
  const { t } = useI18n();
  return (
    <section
      data-testid="checkout-step-1"
      className="bg-surface border border-border rounded-2xl p-6 md:p-8 space-y-5 animate-slide-up"
    >
      <div className="flex items-center justify-between">
        <div>
          <span className="text-caption font-mono uppercase tracking-wider text-secondary">
            {t('checkout.stepOf', { step: 1 })}
          </span>
          <h2 className="text-h2 mt-1">{t('checkout.contactInfoTitle')}</h2>
        </div>
        {!user && (
          <Link
            href="/login?next=%2Fcheckout"
            className="text-small font-medium text-ink underline underline-offset-4"
          >
            {t('checkout.alreadyHaveAccountSignIn')}
          </Link>
        )}
      </div>

      {user && (
        <div
          data-testid="checkout-logged-in-banner"
          className="p-3.5 rounded-xl bg-sage/10 border border-sage/30 text-small text-sage flex items-center gap-2.5"
        >
          <UserCheck size={17} />
          <span>{t('checkout.preFilledNotice')}</span>
        </div>
      )}

      <div className="space-y-4">
        <div>
          <label
            htmlFor="checkout-email"
            className="block text-caption font-mono uppercase tracking-wider text-secondary mb-1.5"
          >
            {t('checkout.emailLabel')}
          </label>
          <input
            id="checkout-email"
            type="email"
            required
            value={email}
            onChange={(e) => onEmailChange(e.target.value)}
            placeholder="you@example.com"
            data-testid="checkout-email-input"
            className="w-full h-12 px-4 rounded-xl border border-border bg-canvas text-base text-ink focus-ring"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label
              htmlFor="checkout-fullname"
              className="block text-caption font-mono uppercase tracking-wider text-secondary mb-1.5"
            >
              {t('checkout.recipientNameLabel')}
            </label>
            <input
              id="checkout-fullname"
              type="text"
              required
              value={fullName}
              onChange={(e) => onFullNameChange(e.target.value)}
              placeholder="Nguyen Van A"
              data-testid="checkout-fullname-input"
              className="w-full h-12 px-4 rounded-xl border border-border bg-canvas text-base text-ink focus-ring"
            />
          </div>

          <div>
            <label
              htmlFor="checkout-phone"
              className="block text-caption font-mono uppercase tracking-wider text-secondary mb-1.5"
            >
              {t('checkout.phoneLabel')}
            </label>
            <input
              id="checkout-phone"
              type="tel"
              required
              value={phone}
              onChange={(e) => onPhoneChange(e.target.value)}
              placeholder="0901234567"
              data-testid="checkout-phone-input"
              className="w-full h-12 px-4 rounded-xl border border-border bg-canvas text-base text-ink focus-ring"
            />
          </div>
        </div>
      </div>

      <div className="pt-4 flex justify-end">
        <button
          type="button"
          onClick={onNext}
          data-testid="checkout-continue-to-shipping"
          className="group h-12 px-6 rounded-xl bg-primary text-primary-foreground font-medium text-small hover:bg-primary/90 inline-flex items-center gap-2 btn-interactive"
        >
          <span>{t('checkout.continueToAddressBtn')}</span>
          <ArrowRight
            size={17}
            className="transition-transform duration-200 group-hover:translate-x-1"
          />
        </button>
      </div>
    </section>
  );
});

export const ShippingAddressStep = memo(function ShippingAddressStep({
  savedAddresses,
  selectedAddressId,
  address,
  city,
  ward,
  onSelectSavedAddress,
  onStreetAddressChange,
  onLocationChange,
  onBack,
  onNext,
}) {
  const { t } = useI18n();
  return (
    <section
      data-testid="checkout-step-2"
      className="relative z-30 bg-surface border border-border rounded-2xl p-6 md:p-8 space-y-5 animate-slide-up"
    >
      <div>
        <span className="text-caption font-mono uppercase tracking-wider text-secondary">
          {t('checkout.stepOf', { step: 2 })}
        </span>
        <h2 className="text-h2 mt-1">{t('checkout.shippingAddressTitle')}</h2>
      </div>

      {savedAddresses?.length > 0 && (
        <div data-testid="saved-addresses-selector" className="space-y-2.5">
          <label className="block text-caption font-mono uppercase tracking-wider text-secondary">
            {t('checkout.savedAddressesLabel')}
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {savedAddresses.map((addr) => {
              const isSelected = selectedAddressId === addr.id;
              return (
                <button
                  key={addr.id}
                  type="button"
                  onClick={() => onSelectSavedAddress(addr)}
                  data-testid={`select-saved-address-${addr.id}`}
                  className={`p-3.5 rounded-xl border text-left transition-gpu duration-200 hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.98] ${
                    isSelected
                      ? 'border-ink bg-canvas ring-1 ring-ink shadow-xs'
                      : 'border-border bg-surface hover:border-ink/40'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-small font-medium text-ink">
                      {addr.fullName}
                    </span>
                    {addr.isDefault && (
                      <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded-full bg-primary text-primary-foreground">
                        {t('checkout.defaultBadge')}
                      </span>
                    )}
                  </div>
                  <p className="text-caption text-secondary mt-1 truncate">
                    {formatVnAddress(addr)}
                  </p>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="space-y-4">
        <div>
          <label
            htmlFor="checkout-address"
            className="block text-caption font-mono uppercase tracking-wider text-secondary mb-1.5"
          >
            {t('checkout.streetAddressLabel')}
          </label>
          <input
            id="checkout-address"
            type="text"
            required
            value={address}
            onChange={(e) => onStreetAddressChange(e.target.value)}
            placeholder="123 Nguyen Trai"
            data-testid="checkout-address-input"
            className="w-full h-12 px-4 rounded-xl border border-border bg-canvas text-base text-ink focus-ring"
          />
        </div>

        <VnAddressSelector
          city={city}
          ward={ward}
          cityTestId="checkout-city-input"
          wardTestId="checkout-ward-input"
          onChange={onLocationChange}
        />
      </div>

      <div className="pt-4 flex items-center justify-between gap-4">
        <button
          type="button"
          onClick={onBack}
          className="h-11 px-5 rounded-xl border border-border bg-surface text-small font-medium text-ink inline-flex items-center gap-2 btn-interactive"
        >
          <ArrowLeft size={16} />
          <span>{t('checkout.backBtn')}</span>
        </button>
        <button
          type="button"
          onClick={onNext}
          data-testid="checkout-continue-to-method"
          className="group h-12 px-6 rounded-xl bg-primary text-primary-foreground font-medium text-small hover:bg-primary/90 inline-flex items-center gap-2 btn-interactive"
        >
          <span>{t('checkout.continueToMethodBtn')}</span>
          <ArrowRight
            size={17}
            className="transition-transform duration-200 group-hover:translate-x-1"
          />
        </button>
      </div>
    </section>
  );
});

export const ShippingMethodStep = memo(function ShippingMethodStep({
  shippingMethod,
  afterDiscount,
  onShippingMethodChange,
  onBack,
  onNext,
}) {
  const { t } = useI18n();
  const qualifiesFree = afterDiscount >= FREE_SHIPPING_THRESHOLD;

  return (
    <section
      data-testid="checkout-step-3"
      className="bg-surface border border-border rounded-2xl p-6 md:p-8 space-y-5 animate-slide-up"
    >
      <div>
        <span className="text-caption font-mono uppercase tracking-wider text-secondary">
          {t('checkout.stepOf', { step: 3 })}
        </span>
        <h2 className="text-h2 mt-1">{t('checkout.shippingMethodTitle')}</h2>
      </div>

      <div className="space-y-3">
        <button
          type="button"
          onClick={() => onShippingMethodChange('standard')}
          data-testid="shipping-method-standard"
          className={`w-full p-4 rounded-xl border text-left flex items-center justify-between transition-gpu duration-200 hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.99] ${
            shippingMethod === 'standard'
              ? 'border-ink bg-canvas ring-1 ring-ink shadow-xs'
              : 'border-border bg-surface hover:border-ink/40'
          }`}
        >
          <div className="flex items-center gap-3">
            <Truck size={18} className="text-ink" />
            <div>
              <p className="text-small font-medium text-ink">
                {t('checkout.standardCourierTitle')}
              </p>
              <p className="text-caption text-secondary">
                {t('checkout.standardCourierDesc')}
              </p>
            </div>
          </div>
          <span className="text-small font-mono font-medium text-ink">
            {qualifiesFree ? t('checkout.free') : formatPrice(30000)}
          </span>
        </button>

        <button
          type="button"
          onClick={() => onShippingMethodChange('express')}
          data-testid="shipping-method-express"
          className={`w-full p-4 rounded-xl border text-left flex items-center justify-between transition-gpu duration-200 hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.99] ${
            shippingMethod === 'express'
              ? 'border-ink bg-canvas ring-1 ring-ink shadow-xs'
              : 'border-border bg-surface hover:border-ink/40'
          }`}
        >
          <div className="flex items-center gap-3">
            <Truck size={18} className="text-ink" />
            <div>
              <p className="text-small font-medium text-ink">
                {t('checkout.expressCourierTitle')}
              </p>
              <p className="text-caption text-secondary">
                {t('checkout.expressCourierDesc')}
              </p>
            </div>
          </div>
          <span className="text-small font-mono font-medium text-ink">
            {qualifiesFree ? t('checkout.free') : formatPrice(50000)}
          </span>
        </button>
      </div>

      <div className="pt-4 flex items-center justify-between gap-4">
        <button
          type="button"
          onClick={onBack}
          className="h-11 px-5 rounded-xl border border-border bg-surface text-small font-medium text-ink inline-flex items-center gap-2 btn-interactive"
        >
          <ArrowLeft size={16} />
          <span>{t('checkout.backBtn')}</span>
        </button>
        <button
          type="button"
          onClick={onNext}
          data-testid="checkout-continue-to-payment"
          className="group h-12 px-6 rounded-xl bg-primary text-primary-foreground font-medium text-small hover:bg-primary/90 inline-flex items-center gap-2 btn-interactive"
        >
          <span>{t('checkout.continueToPaymentBtn')}</span>
          <ArrowRight
            size={17}
            className="transition-transform duration-200 group-hover:translate-x-1"
          />
        </button>
      </div>
    </section>
  );
});

export const PaymentMethodStep = memo(function PaymentMethodStep({
  paymentMethod,
  notes,
  onPaymentMethodChange,
  onNotesChange,
  onBack,
  onNext,
}) {
  const { t } = useI18n();
  return (
    <section
      data-testid="checkout-step-4"
      className="bg-surface border border-border rounded-2xl p-6 md:p-8 space-y-6 animate-slide-up"
    >
      <div>
        <span className="text-caption font-mono uppercase tracking-wider text-secondary">
          {t('checkout.stepOf', { step: 4 })}
        </span>
        <h2 className="text-h2 mt-1">{t('checkout.paymentMethodTitle')}</h2>
      </div>

      <div className="space-y-3" data-testid="payment-methods-list">
        {PAYMENT_OPTIONS.map((opt) => (
          <button
            key={opt.value}
            type="button"
            onClick={() => onPaymentMethodChange(opt.value)}
            data-testid={`payment-method-${opt.value}`}
            className={`w-full p-4 rounded-xl border text-left flex items-center justify-between transition-gpu duration-200 hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.99] ${
              paymentMethod === opt.value
                ? 'border-ink bg-canvas ring-1 ring-ink shadow-xs'
                : 'border-border bg-surface hover:border-ink/40'
            }`}
          >
            <div className="flex items-center gap-3">
              <CreditCard size={18} className="text-ink" />
              <div>
                <p className="text-small font-medium text-ink">{t(opt.titleKey)}</p>
                <p className="text-caption text-secondary">{t(opt.descKey)}</p>
              </div>
            </div>
            <span
              className={`w-4 h-4 rounded-full border flex items-center justify-center ${
                paymentMethod === opt.value ? 'border-primary bg-primary' : 'border-border'
              }`}
            >
              {paymentMethod === opt.value && (
                <span className="w-1.5 h-1.5 rounded-full bg-primary-foreground animate-scale-in" />
              )}
            </span>
          </button>
        ))}
      </div>

      <div>
        <label
          htmlFor="checkout-delivery-notes"
          className="block text-caption font-mono uppercase tracking-wider text-secondary mb-1.5"
        >
          {t('checkout.deliveryNotesLabel')}
        </label>
        <textarea
          id="checkout-delivery-notes"
          rows={2}
          value={notes}
          onChange={(e) => onNotesChange(e.target.value)}
          placeholder={t('checkout.deliveryNotesPlaceholder')}
          className="w-full p-3.5 rounded-xl border border-border bg-canvas text-small text-ink focus-ring"
        />
      </div>

      <div className="pt-4 flex items-center justify-between gap-4">
        <button
          type="button"
          onClick={onBack}
          className="h-11 px-5 rounded-xl border border-border bg-surface text-small font-medium text-ink inline-flex items-center gap-2 btn-interactive"
        >
          <ArrowLeft size={16} />
          <span>{t('checkout.backBtn')}</span>
        </button>
        <button
          type="button"
          onClick={onNext}
          data-testid="checkout-continue-to-review"
          className="group h-12 px-6 rounded-xl bg-primary text-primary-foreground font-medium text-small hover:bg-primary/90 inline-flex items-center gap-2 btn-interactive"
        >
          <span>{t('checkout.reviewOrderBtn')}</span>
          <ArrowRight
            size={17}
            className="transition-transform duration-200 group-hover:translate-x-1"
          />
        </button>
      </div>
    </section>
  );
});

export const OrderReviewStep = memo(function OrderReviewStep({
  fullName,
  email,
  phone,
  address,
  ward,
  city,
  paymentMethod,
  shippingMethod,
  totalAmount,
  placingOrder,
  hasItems,
  onEditStep,
  onPlaceOrder,
}) {
  const { t } = useI18n();
  return (
    <section
      data-testid="checkout-step-5"
      className="bg-surface border border-border rounded-2xl p-6 md:p-8 space-y-6 animate-slide-up"
    >
      <div>
        <span className="text-caption font-mono uppercase tracking-wider text-secondary">
          {t('checkout.stepOf', { step: 5 })}
        </span>
        <h2 className="text-h2 mt-1">{t('checkout.reviewConfirmTitle')}</h2>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-small">
        <div className="p-4 rounded-xl bg-canvas border border-border">
          <div className="flex items-center justify-between mb-1">
            <span className="text-caption font-mono uppercase text-secondary">
              {t('checkout.contactAndRecipient')}
            </span>
            <button
              type="button"
              onClick={() => onEditStep(1)}
              className="text-caption underline hover:text-ink transition-colors"
            >
              {t('checkout.editBtn')}
            </button>
          </div>
          <p className="font-medium text-ink">{fullName}</p>
          <p className="text-secondary">{email}</p>
          <p className="text-secondary font-mono">{phone}</p>
        </div>

        <div className="p-4 rounded-xl bg-canvas border border-border">
          <div className="flex items-center justify-between mb-1">
            <span className="text-caption font-mono uppercase text-secondary">
              {t('checkout.destinationAndPayment')}
            </span>
            <button
              type="button"
              onClick={() => onEditStep(2)}
              className="text-caption underline hover:text-ink transition-colors"
            >
              {t('checkout.editBtn')}
            </button>
          </div>
          <p className="font-medium text-ink">
            {formatVnAddress({ address, ward, city })}
          </p>
          <p className="text-secondary mt-1 uppercase font-mono text-caption">
            {t('checkout.paymentSummaryLine', {
              payment: paymentMethod,
              shipping: shippingMethod,
            })}
          </p>
        </div>
      </div>

      <div className="pt-4 flex items-center justify-between gap-4">
        <button
          type="button"
          onClick={() => onEditStep(4)}
          className="h-11 px-5 rounded-xl border border-border bg-surface text-small font-medium text-ink inline-flex items-center gap-2 btn-interactive"
        >
          <ArrowLeft size={16} />
          <span>{t('checkout.backBtn')}</span>
        </button>
        <button
          type="button"
          onClick={onPlaceOrder}
          disabled={placingOrder || !hasItems}
          data-testid="place-order-button"
          className="h-12 px-8 rounded-xl bg-primary text-primary-foreground font-medium text-small hover:bg-primary/90 disabled:opacity-50 inline-flex items-center gap-2 btn-interactive"
        >
          <Check size={18} />
          <span>
            {placingOrder
              ? t('checkout.processingOrder')
              : t('checkout.placeOrderPrice', { price: formatPrice(totalAmount) })}
          </span>
        </button>
      </div>
    </section>
  );
});
