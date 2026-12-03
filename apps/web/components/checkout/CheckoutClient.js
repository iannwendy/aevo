'use client';

import { useEffect, useState, useMemo, useCallback } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { cartApi, discountsApi, ordersApi } from '../../lib/api';
import { fetchProfile } from '../../lib/auth-client';
import { formatPrice } from '../../lib/utils';
import { useI18n } from '../../lib/i18n';
import {
  findMatchingProvince,
  findMatchingWard,
  preloadVnAdminIndex,
} from '../address/VnAddressSelector';
import {
  ContactInfoStep,
  ShippingAddressStep,
  ShippingMethodStep,
  PaymentMethodStep,
  OrderReviewStep,
} from './CheckoutSteps';
import CheckoutOrderSummary, {
  POINT_VALUE,
  computeCheckoutFinancials,
} from './CheckoutOrderSummary';

const STEPS = [
  { id: 1, key: 'information', labelKey: 'checkout.step1Tab' },
  { id: 2, key: 'shipping-address', labelKey: 'checkout.step2Tab' },
  { id: 3, key: 'shipping-method', labelKey: 'checkout.step3Tab' },
  { id: 4, key: 'payment', labelKey: 'checkout.step4Tab' },
  { id: 5, key: 'review', labelKey: 'checkout.step5Tab' },
];

function pickDefaultAddress(user) {
  const list = user?.addresses || [];
  return list.find((a) => a.isDefault) || list[0] || null;
}

export default function CheckoutClient({ initialUser = null, initialCart = null }) {
  const router = useRouter();
  const { t } = useI18n();
  const defaultAddr = pickDefaultAddress(initialUser);

  const [step, setStep] = useState(1);
  const [user, setUser] = useState(initialUser);
  const [cart, setCart] = useState(
    initialCart || { items: [], subtotal: 0, shippingFee: 0, taxAmount: 0, total: 0 }
  );
  const [loading, setLoading] = useState(!initialCart);

  // Step 1 & Step 2 fields (pre-filled if initialUser is provided)
  const [email, setEmail] = useState(initialUser?.email || '');
  const [fullName, setFullName] = useState(
    defaultAddr?.fullName || initialUser?.fullName || ''
  );
  const [phone, setPhone] = useState(defaultAddr?.phone || '');

  const [selectedAddressId, setSelectedAddressId] = useState(defaultAddr?.id || '');
  const [address, setAddress] = useState(defaultAddr?.address || '');
  const [ward, setWard] = useState(defaultAddr?.ward || 'Phường Bến Thành');
  const [district, setDistrict] = useState('');
  const [city, setCity] = useState(defaultAddr?.city || 'Thành phố Hồ Chí Minh');

  // Step 3: Shipping Method
  const [shippingMethod, setShippingMethod] = useState('standard');

  // Step 4: Payment, Discount Code, Loyalty Points
  const [paymentMethod, setPaymentMethod] = useState('cod');
  const [notes, setNotes] = useState('');

  const [discountInput, setDiscountInput] = useState('');
  const [appliedDiscount, setAppliedDiscount] = useState(null);
  const [discountFeedback, setDiscountFeedback] = useState(null);
  const [validatingDiscount, setValidatingDiscount] = useState(false);

  const [pointsInput, setPointsInput] = useState('');
  const [appliedPoints, setAppliedPoints] = useState(0);
  const [pointsFeedback, setPointsFeedback] = useState(null);

  // Submission state
  const [stepError, setStepError] = useState(null);
  const [placingOrder, setPlacingOrder] = useState(false);
  const [shakeKey, setShakeKey] = useState(0);

  const triggerErrorShake = useCallback(() => setShakeKey((k) => k + 1), []);

  useEffect(() => {
    preloadVnAdminIndex().catch(() => {});
  }, []);

  useEffect(() => {
    // Always re-sync profile & cart on mount so Next.js 14 Client Router Cache
    // never displays stale totals, addresses, loyalty balances, or ghost items.
    let active = true;
    async function loadCheckoutState() {
      try {
        if (!initialCart) setLoading(true);
        const [profRes, cartRes] = await Promise.all([
          fetchProfile(),
          cartApi.getCart(),
        ]);
        if (!active) return;

        if (profRes?.status === 'ok' && profRes.user) {
          const u = profRes.user;
          setUser(u);
          const def = pickDefaultAddress(u);
          setEmail((prev) => prev || u.email || '');
          setFullName((prev) => prev || def?.fullName || u.fullName || '');
          if (def) {
            const matchedProv = findMatchingProvince(def.city || 'Thành phố Hồ Chí Minh');
            const matchedW = findMatchingWard(matchedProv, def.ward);
            setSelectedAddressId((prev) => prev || def.id);
            setPhone((prev) => prev || def.phone || '');
            setAddress((prev) => prev || def.address || '');
            setWard((prev) => (matchedW ? matchedW.name : prev || 'Phường Bến Thành'));
            setDistrict('');
            setCity((prev) => (matchedProv ? matchedProv.name : prev || 'Thành phố Hồ Chí Minh'));
          }
        } else if (profRes?.status === 'unauthenticated') {
          setUser(null);
        }

        if (cartRes?.data) {
          setCart(cartRes.data);
          if (typeof window !== 'undefined') {
            const count =
              typeof cartRes.data?.itemCount === 'number'
                ? cartRes.data.itemCount
                : (cartRes.data?.items || []).reduce((s, i) => s + (i.quantity || 0), 0);
            window.dispatchEvent(new CustomEvent('aevo:cart-updated', { detail: { count } }));
          }
        }
      } catch (err) {
        console.error('Failed to initialize checkout:', err);
      } finally {
        if (active) setLoading(false);
      }
    }
    loadCheckoutState();
    return () => {
      active = false;
    };
  }, [initialUser, initialCart]);

  const handleSelectSavedAddress = useCallback(
    (addr) => {
      const matchedProv = findMatchingProvince(addr.city || 'Thành phố Hồ Chí Minh');
      const matchedW = findMatchingWard(matchedProv, addr.ward);
      setSelectedAddressId(addr.id);
      setFullName(addr.fullName || user?.fullName || '');
      setPhone(addr.phone || '');
      setAddress(addr.address || '');
      setWard(matchedW ? matchedW.name : 'Phường Bến Thành');
      setDistrict('');
      setCity(matchedProv ? matchedProv.name : 'Thành phố Hồ Chí Minh');
    },
    [user?.fullName]
  );

  const handleStreetAddressChange = useCallback((nextAddress) => {
    setAddress(nextAddress);
    setSelectedAddressId('');
  }, []);

  const handleLocationChange = useCallback(({ city: nextCity, ward: nextWard }) => {
    setCity(nextCity);
    setWard(nextWard);
    setDistrict('');
    setSelectedAddressId('');
  }, []);

  // Financial calculations
  const items = useMemo(
    () =>
      [...(cart?.items || [])].sort(
        (a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
      ),
    [cart?.items]
  );

  const {
    subtotal,
    discountAmount,
    afterDiscount,
    shippingFee,
    taxAmount,
    loyaltyDiscount,
    totalAmount,
    estimatedEarnedPoints,
  } = useMemo(
    () =>
      computeCheckoutFinancials({
        items,
        appliedDiscount,
        shippingMethod,
        appliedPoints,
      }),
    [items, appliedDiscount, shippingMethod, appliedPoints]
  );

  const handleApplyDiscount = useCallback(
    async (e) => {
      if (e) e.preventDefault();
      const clean = discountInput.trim().toUpperCase();
      if (!clean) {
        setDiscountFeedback({ type: 'error', message: t('checkout.enterDiscountError') });
        triggerErrorShake();
        return;
      }

      setValidatingDiscount(true);
      setDiscountFeedback(null);
      try {
        const res = await discountsApi.validate(clean, { subtotal });
        setAppliedDiscount(res.data);
        setDiscountFeedback({
          type: 'success',
          message: t('checkout.discountAppliedMsg', {
            code: res.data.code,
            remaining: res.data.remainingUses,
          }),
        });
      } catch (err) {
        setAppliedDiscount(null);
        const msg = err?.response?.data?.error || t('checkout.invalidDiscountError');
        setDiscountFeedback({ type: 'error', message: msg });
        triggerErrorShake();
      } finally {
        setValidatingDiscount(false);
      }
    },
    [discountInput, subtotal, t, triggerErrorShake]
  );

  const handleApplyPoints = useCallback(
    (e) => {
      if (e) e.preventDefault();
      if (!user) {
        setPointsFeedback({ type: 'error', message: t('checkout.signInToRedeemError') });
        triggerErrorShake();
        return;
      }
      const pts = parseInt(pointsInput, 10);
      if (Number.isNaN(pts) || pts < 0) {
        setPointsFeedback({ type: 'error', message: t('checkout.validPointsError') });
        triggerErrorShake();
        return;
      }
      const available = user.loyaltyPoints || 0;
      if (pts > available) {
        setPointsFeedback({
          type: 'error',
          message: t('checkout.insufficientPointsError', { available }),
        });
        triggerErrorShake();
        return;
      }
      setAppliedPoints(pts);
      setPointsFeedback({
        type: 'success',
        message:
          pts > 0
            ? t('checkout.redeemedPointsMsg', {
                points: pts,
                amount: formatPrice(pts * POINT_VALUE),
              })
            : t('checkout.pointsClearedMsg'),
      });
    },
    [pointsInput, t, triggerErrorShake, user]
  );

  const handleNextStep = useCallback(() => {
    setStepError(null);
    if (step === 1) {
      if (!email.trim() || !email.includes('@')) {
        setStepError(t('checkout.validEmailError'));
        triggerErrorShake();
        return;
      }
      if (!fullName.trim()) {
        setStepError(t('checkout.recipientNameError'));
        triggerErrorShake();
        return;
      }
      if (!phone.trim()) {
        setStepError(t('checkout.phoneError'));
        triggerErrorShake();
        return;
      }
    } else if (step === 2) {
      if (!address.trim() || !city.trim()) {
        setStepError(t('checkout.addressCityError'));
        triggerErrorShake();
        return;
      }
    }
    setStep((s) => Math.min(5, s + 1));
  }, [address, city, email, fullName, phone, step, t, triggerErrorShake]);

  const handlePlaceOrder = useCallback(async () => {
    setStepError(null);
    if (!email.trim() || !fullName.trim() || !phone.trim() || !address.trim()) {
      setStepError(t('checkout.completeDetailsError'));
      triggerErrorShake();
      return;
    }

    setPlacingOrder(true);
    try {
      const payload = {
        shippingAddress: {
          email: email.trim(),
          fullName: fullName.trim(),
          phone: phone.trim(),
          address: address.trim(),
          ward: ward.trim() || null,
          district: district.trim() || null,
          city: city.trim() || 'Ho Chi Minh City',
        },
        addressId: selectedAddressId || undefined,
        shippingMethod,
        paymentMethod,
        discountCode: appliedDiscount?.code || undefined,
        usedLoyaltyPoints: appliedPoints || 0,
        notes: notes.trim() || undefined,
      };

      const res = await ordersApi.create(payload);
      const createdOrder = res.data;

      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('aevo:cart-updated', { detail: { count: 0 } })
        );
      }

      router.push(
        `/checkout/success?orderNumber=${encodeURIComponent(createdOrder.orderNumber)}`
      );
    } catch (err) {
      const msg = err?.response?.data?.error || t('checkout.placeOrderError');
      setStepError(msg);
      triggerErrorShake();
      setPlacingOrder(false);
    }
  }, [
    address,
    appliedDiscount?.code,
    appliedPoints,
    city,
    district,
    email,
    fullName,
    notes,
    paymentMethod,
    phone,
    router,
    selectedAddressId,
    shippingMethod,
    t,
    triggerErrorShake,
    ward,
  ]);

  return (
    <div className="pt-[72px]" data-testid="checkout-page">
      <div className="container-main py-10 md:py-14">
        {/* Breadcrumb */}
        <nav
          aria-label="Breadcrumb"
          className="text-caption font-mono uppercase tracking-wider text-secondary mb-4"
        >
          <Link href="/cart" className="hover:text-ink transition-colors">
            {t('checkout.breadcrumbCart')}
          </Link>
          <span className="mx-2">/</span>
          <span className="text-ink">{t('checkout.breadcrumbCheckout')}</span>
        </nav>

        <div className="pb-8 border-b border-border flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div>
            <h1 className="text-h1">{t('checkout.title')}</h1>
            <p className="text-body text-secondary mt-1">
              {user
                ? t('checkout.signedInAs', { name: user.fullName, email: user.email })
                : t('checkout.guestNotice')}
            </p>
          </div>

          <div className="flex flex-col sm:items-end gap-2">
            {/* Mobile compact total preview */}
            {items.length > 0 && (
              <div className="lg:hidden text-caption font-mono text-secondary">
                {t('checkout.total')}:{' '}
                <strong
                  key={`hdr-total-${totalAmount}`}
                  className="inline-block text-ink animate-value-swap"
                >
                  {formatPrice(totalAmount)}
                </strong>
              </div>
            )}

            {/* 5-Step Progress Indicator */}
            <div
              data-testid="checkout-steps-indicator"
              className="flex flex-wrap items-center gap-1.5"
            >
              {STEPS.map((s) => {
                const isCurrent = step === s.id;
                const isCompleted = step > s.id;
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => {
                      if (s.id <= step) setStep(s.id);
                    }}
                    data-testid={`checkout-step-tab-${s.id}`}
                    className={`px-3 py-1.5 rounded-lg text-caption font-mono transition-gpu duration-200 hover:-translate-y-0.5 active:translate-y-0 active:scale-95 ${
                      isCurrent
                        ? 'bg-primary text-primary-foreground font-medium shadow-xs'
                        : isCompleted
                        ? 'bg-sage/15 text-success font-medium'
                        : 'bg-surface border border-border text-secondary'
                    }`}
                  >
                    {t(s.labelKey)}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {stepError && (
          <div
            key={`step-err-${shakeKey}`}
            data-testid="checkout-error"
            className="mt-6 p-4 rounded-xl border border-danger/30 bg-danger/10 text-danger text-small animate-error-shake"
          >
            {stepError}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 pt-8">
          {/* Left Column: Modular 5-Step Checkout Panels */}
          <div className="lg:col-span-7 space-y-6">
            {step === 1 && (
              <ContactInfoStep
                user={user}
                email={email}
                fullName={fullName}
                phone={phone}
                onEmailChange={setEmail}
                onFullNameChange={setFullName}
                onPhoneChange={setPhone}
                onNext={handleNextStep}
              />
            )}

            {step === 2 && (
              <ShippingAddressStep
                savedAddresses={user?.addresses}
                selectedAddressId={selectedAddressId}
                address={address}
                city={city}
                ward={ward}
                onSelectSavedAddress={handleSelectSavedAddress}
                onStreetAddressChange={handleStreetAddressChange}
                onLocationChange={handleLocationChange}
                onBack={() => setStep(1)}
                onNext={handleNextStep}
              />
            )}

            {step === 3 && (
              <ShippingMethodStep
                shippingMethod={shippingMethod}
                afterDiscount={afterDiscount}
                onShippingMethodChange={setShippingMethod}
                onBack={() => setStep(2)}
                onNext={handleNextStep}
              />
            )}

            {step === 4 && (
              <PaymentMethodStep
                paymentMethod={paymentMethod}
                notes={notes}
                onPaymentMethodChange={setPaymentMethod}
                onNotesChange={setNotes}
                onBack={() => setStep(3)}
                onNext={handleNextStep}
              />
            )}

            {step === 5 && (
              <OrderReviewStep
                fullName={fullName}
                email={email}
                phone={phone}
                address={address}
                ward={ward}
                city={city}
                paymentMethod={paymentMethod}
                shippingMethod={shippingMethod}
                totalAmount={totalAmount}
                placingOrder={placingOrder}
                hasItems={items.length > 0}
                onEditStep={setStep}
                onPlaceOrder={handlePlaceOrder}
              />
            )}
          </div>

          {/* Right Column: Memoized Order Summary + Discount Code + Loyalty Points */}
          <CheckoutOrderSummary
            user={user}
            loading={loading}
            items={items}
            subtotal={subtotal}
            discountAmount={discountAmount}
            appliedDiscount={appliedDiscount}
            shippingFee={shippingFee}
            taxAmount={taxAmount}
            loyaltyDiscount={loyaltyDiscount}
            appliedPoints={appliedPoints}
            totalAmount={totalAmount}
            estimatedEarnedPoints={estimatedEarnedPoints}
            discountInput={discountInput}
            onDiscountInputChange={setDiscountInput}
            onApplyDiscount={handleApplyDiscount}
            validatingDiscount={validatingDiscount}
            discountFeedback={discountFeedback}
            pointsInput={pointsInput}
            onPointsInputChange={setPointsInput}
            onApplyPoints={handleApplyPoints}
            pointsFeedback={pointsFeedback}
            shakeKey={shakeKey}
          />
        </div>
      </div>
    </div>
  );
}
