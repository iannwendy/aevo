'use client';

import { useState, useMemo, memo } from 'react';
import Link from 'next/link';
import { Star, Sparkles, MessageSquare, Radio } from 'lucide-react';
import { reviewsApi } from '../../lib/api';
import { useI18n } from '../../lib/i18n';

const POS_PATTERN =
  /(excellent|great|good|solid|fast|smooth|quiet|cool|crisp|worth|recommend|love|best|tuyệt vời|xuất sắc|rất tốt|đáng tiền|hài lòng|mượt|nhanh|mát|êm|sắc nét|đẹp|chắc chắn|tốt|ngon)/i;
const NEG_PATTERN =
  /(terrible|awful|worst|defective|broken|overheat|noisy|slow|lag|disappointed|bad|poor|thất vọng|tệ|kém|lỗi|hỏng|quá nóng|ồn|giật|chậm|không đáng)/i;
const NEGATED_NEG_PATTERN =
  /(?<![\p{L}\p{N}_])(not|no|never|không|chẳng|chưa)\s+(quá\s+)?(bad|poor|hot|noisy|loud|slow|lag|nóng|ồn|lỗi|giật|chậm|tệ)(?![\p{L}\p{N}_])/iu;
const NEGATED_POS_PATTERN =
  /(?<![\p{L}\p{N}_])(not|no|never|không|chẳng|chưa)\s+(rất\s+)?(good|great|worth|fast|smooth|quiet|tốt|ngon|đẹp|mượt|nhanh|mát|êm|hài lòng)(?![\p{L}\p{N}_])/iu;

function resolveReviewSentiment(rev) {
  if (rev?.sentiment?.label) return rev.sentiment;
  const text = String(rev?.comment || '').toLowerCase();
  if (NEGATED_POS_PATTERN.test(text)) {
    return { label: 'NEGATIVE', score: -0.55 };
  }
  if (NEGATED_NEG_PATTERN.test(text)) {
    return { label: 'POSITIVE', score: 0.55 };
  }
  if (NEG_PATTERN.test(text) || (typeof rev?.rating === 'number' && rev.rating <= 2)) {
    return { label: 'NEGATIVE', score: -0.6 };
  }
  if (POS_PATTERN.test(text) || (typeof rev?.rating === 'number' && rev.rating >= 4)) {
    return { label: 'POSITIVE', score: 0.75 };
  }
  return { label: 'NEUTRAL', score: 0 };
}

function computeSentimentSummaryClient(reviews = []) {
  if (!reviews.length) {
    return {
      positiveRate: 0,
      neutralRate: 0,
      negativeRate: 0,
      positiveCount: 0,
      neutralCount: 0,
      negativeCount: 0,
    };
  }
  let pos = 0;
  let neu = 0;
  let neg = 0;
  for (const r of reviews) {
    const s = resolveReviewSentiment(r);
    if (s.label === 'POSITIVE') pos += 1;
    else if (s.label === 'NEGATIVE') neg += 1;
    else neu += 1;
  }
  const total = reviews.length;
  return {
    positiveCount: pos,
    neutralCount: neu,
    negativeCount: neg,
    positiveRate: Math.round((pos / total) * 100),
    neutralRate: Math.round((neu / total) * 100),
    negativeRate: Math.round((neg / total) * 100),
  };
}

const ProductReviewsSection = memo(function ProductReviewsSection({
  productId,
  productName,
  reviews,
  reviewStats,
  socketConnected,
  currentUser,
  onReviewCreated,
}) {
  const { locale, t } = useI18n();

  const [guestName, setGuestName] = useState('');
  const [ratingInput, setRatingInput] = useState(5);
  const [hoverRating, setHoverRating] = useState(0);
  const [commentInput, setCommentInput] = useState('');
  const [submittingReview, setSubmittingReview] = useState(false);
  const [reviewFeedback, setReviewFeedback] = useState(null);

  const sentimentSummary = useMemo(
    () => computeSentimentSummaryClient(reviews),
    [reviews]
  );

  const enrichedReviews = useMemo(
    () =>
      (reviews || []).map((rev) => ({
        rev,
        sentiment: resolveReviewSentiment(rev),
      })),
    [reviews]
  );

  const handleSubmitReview = async (e) => {
    e.preventDefault();
    if (!productId) return;

    const trimmedComment = commentInput.trim();
    if (!currentUser && !trimmedComment) {
      setReviewFeedback({ type: 'error', message: t('productDetail.commentRequiredError') });
      return;
    }

    setSubmittingReview(true);
    setReviewFeedback(null);

    try {
      const payload = {
        productId,
        comment: trimmedComment,
      };

      if (currentUser) {
        payload.rating = ratingInput;
      } else {
        payload.guestName = guestName.trim() || t('productDetail.guestBadge');
      }

      const res = await reviewsApi.create(payload);
      const created = res.data;
      onReviewCreated(created);

      setCommentInput('');
      if (!currentUser) setGuestName('');
      setReviewFeedback({
        type: 'success',
        message: currentUser
          ? t('productDetail.reviewPublishedSuccess')
          : t('productDetail.guestCommentPostedSuccess'),
      });
    } catch (err) {
      const msg = err?.response?.data?.error || t('productDetail.reviewSubmitError');
      setReviewFeedback({ type: 'error', message: msg });
    } finally {
      setSubmittingReview(false);
    }
  };

  return (
    <section
      id="reviews"
      data-testid="reviews-section"
      className="mt-16 pt-12 border-t border-border section-contain"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-8">
        <div>
          <div className="inline-flex items-center gap-2 text-caption font-mono uppercase tracking-wider text-secondary mb-2">
            <MessageSquare size={13} />
            <span>{t('productDetail.reviewsBadge')}</span>
          </div>
          <h2 className="text-h2">{t('productDetail.reviewsTitle')}</h2>
        </div>

        <div
          data-testid="realtime-status"
          className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-surface border border-border text-caption font-mono text-secondary"
        >
          <Radio
            size={13}
            className={socketConnected ? 'text-success animate-pulse' : 'text-secondary'}
          />
          <span>
            {socketConnected
              ? t('productDetail.liveUpdatesActive')
              : t('productDetail.realtimeReady')}
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-10">
        {/* Left Column: Rating Summary + Distribution + Review Form */}
        <div className="lg:col-span-5 space-y-6">
          {/* Rating Distribution Card */}
          <div
            data-testid="rating-distribution"
            className="bg-surface border border-border rounded-2xl p-6"
          >
            <div className="flex items-center gap-6 pb-6 border-b border-border">
              <div>
                <div
                  data-testid="reviews-average-score"
                  className="text-4xl font-display font-medium text-ink"
                >
                  {reviewStats.averageRating.toFixed(1)}
                </div>
                <div className="flex items-center gap-1 mt-1">
                  {[1, 2, 3, 4, 5].map((s) => (
                    <Star
                      key={s}
                      size={14}
                      className={
                        s <= Math.round(reviewStats.averageRating)
                          ? 'fill-ink text-ink'
                          : 'text-border'
                      }
                    />
                  ))}
                </div>
              </div>
              <div className="text-small text-secondary">
                <div>
                  <strong className="text-ink font-medium">
                    {reviewStats.reviewCount}
                  </strong>{' '}
                  {t('productDetail.totalCommentsReviews')}
                </div>
                <div className="text-caption mt-0.5">
                  {reviewStats.ratingCount}{' '}
                  {reviewStats.ratingCount === 1
                    ? t('productDetail.verifiedStarRatingSingular')
                    : t('productDetail.verifiedStarRatingPlural')}
                </div>
              </div>
            </div>

            <div className="mt-5 space-y-2.5">
              {[5, 4, 3, 2, 1].map((star) => {
                const count = reviewStats.ratingDistribution[star] || 0;
                const pct =
                  reviewStats.ratingCount > 0
                    ? Math.round((count / reviewStats.ratingCount) * 100)
                    : 0;
                return (
                  <div
                    key={star}
                    data-testid={`rating-bar-${star}`}
                    className="flex items-center gap-3 text-caption"
                  >
                    <span className="w-10 font-mono text-secondary">{star} ★</span>
                    <div className="flex-1 h-2 rounded-full bg-canvas overflow-hidden">
                      <div
                        className="w-full h-full bg-ink rounded-full origin-left transition-transform duration-300 ease-out"
                        style={{ transform: `scaleX(${pct / 100})` }}
                      />
                    </div>
                    <span className="w-8 text-right font-mono text-secondary">
                      {count}
                    </span>
                  </div>
                );
              })}
            </div>

            {/* AI Review Sentiment Analysis Breakdown (memoized) */}
            <div
              data-testid="ai-sentiment-summary"
              className="mt-5 pt-4 border-t border-border"
            >
              <div className="text-[11px] font-mono uppercase tracking-wider text-secondary mb-2">
                {t('ai.sentimentSummaryTitle')}
              </div>
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="p-2 rounded-xl bg-canvas border border-border">
                  <div
                    data-testid="sentiment-positive-rate"
                    className="text-small font-mono font-medium text-ink"
                  >
                    {sentimentSummary.positiveRate}%
                  </div>
                  <div className="text-[10px] text-secondary">
                    {t('ai.sentimentPositive')} ({sentimentSummary.positiveCount})
                  </div>
                </div>
                <div className="p-2 rounded-xl bg-canvas border border-border">
                  <div
                    data-testid="sentiment-neutral-rate"
                    className="text-small font-mono font-medium text-ink"
                  >
                    {sentimentSummary.neutralRate}%
                  </div>
                  <div className="text-[10px] text-secondary">
                    {t('ai.sentimentNeutral')} ({sentimentSummary.neutralCount})
                  </div>
                </div>
                <div className="p-2 rounded-xl bg-canvas border border-border">
                  <div
                    data-testid="sentiment-negative-rate"
                    className="text-small font-mono font-medium text-ink"
                  >
                    {sentimentSummary.negativeRate}%
                  </div>
                  <div className="text-[10px] text-secondary">
                    {t('ai.sentimentNegative')} ({sentimentSummary.negativeCount})
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Write a Comment / Rating Form */}
          <form
            onSubmit={handleSubmitReview}
            data-testid="review-form"
            className="bg-surface border border-border rounded-2xl p-6 space-y-4"
          >
            <h3 className="text-h3">{t('productDetail.leaveReviewTitle')}</h3>

            {currentUser ? (
              <div>
                <div className="text-caption text-secondary mb-2">
                  {t('productDetail.postingAs')}{' '}
                  <strong className="text-ink font-medium">
                    {currentUser.fullName || currentUser.email}
                  </strong>
                </div>

                <label className="block text-caption font-mono uppercase tracking-wider text-secondary mb-2">
                  {t('productDetail.yourStarRating')}
                </label>
                <div className="flex items-center gap-1.5" data-testid="star-rating-picker">
                  {[1, 2, 3, 4, 5].map((star) => {
                    const active = (hoverRating || ratingInput) >= star;
                    return (
                      <button
                        key={star}
                        type="button"
                        onClick={() => setRatingInput(star)}
                        onMouseEnter={() => setHoverRating(star)}
                        onMouseLeave={() => setHoverRating(0)}
                        data-testid={`star-option-${star}`}
                        aria-label={`Rate ${star} stars`}
                        className="p-1.5 rounded-lg hover:bg-canvas transition-gpu duration-150 hover:scale-125 active:scale-95"
                      >
                        <Star
                          size={22}
                          className={active ? 'fill-ink text-ink' : 'text-border'}
                        />
                      </button>
                    );
                  })}
                  <span className="ml-2 text-small font-mono text-secondary">
                    {ratingInput} / 5
                  </span>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="p-3 rounded-xl bg-canvas border border-border text-caption text-secondary">
                  {t('productDetail.guestNoticePrefix')}{' '}
                  <Link
                    href="/login"
                    className="text-ink font-medium underline underline-offset-4"
                  >
                    {t('productDetail.signInLink')}
                  </Link>
                  .
                </div>
                <div>
                  <label
                    htmlFor="review-guest-name"
                    className="block text-caption font-mono uppercase tracking-wider text-secondary mb-1.5"
                  >
                    {t('productDetail.yourNameOptional')}
                  </label>
                  <input
                    id="review-guest-name"
                    type="text"
                    value={guestName}
                    onChange={(e) => setGuestName(e.target.value)}
                    placeholder={t('productDetail.yourNamePlaceholder')}
                    data-testid="review-guest-name-input"
                    className="w-full h-11 px-3.5 rounded-xl border border-border bg-canvas text-small text-ink placeholder:text-secondary focus-ring"
                  />
                </div>
              </div>
            )}

            <div>
              <label
                htmlFor="review-comment"
                className="block text-caption font-mono uppercase tracking-wider text-secondary mb-1.5"
              >
                {currentUser
                  ? t('productDetail.yourCommentOptionalLabel')
                  : t('productDetail.yourCommentLabel')}
              </label>
              <textarea
                id="review-comment"
                rows={4}
                required={!currentUser}
                value={commentInput}
                onChange={(e) => setCommentInput(e.target.value)}
                placeholder={t('productDetail.yourCommentPlaceholder')}
                data-testid="review-comment-input"
                className="w-full p-3.5 rounded-xl border border-border bg-canvas text-small text-ink placeholder:text-secondary focus-ring"
              />
            </div>

            {reviewFeedback && (
              <div
                data-testid="review-feedback"
                className={`p-3 rounded-xl text-caption border animate-slide-up ${
                  reviewFeedback.type === 'success'
                    ? 'bg-success/10 border-success/30 text-success'
                    : 'bg-danger/10 border-danger/30 text-danger'
                }`}
              >
                {reviewFeedback.message}
              </div>
            )}

            <button
              type="submit"
              disabled={submittingReview}
              data-testid="review-submit-button"
              className="w-full h-11 rounded-xl bg-primary text-primary-foreground text-small font-medium hover:bg-primary/90 disabled:opacity-50 btn-interactive"
            >
              {submittingReview
                ? t('productDetail.submitting')
                : currentUser
                ? t('productDetail.submitReviewAndRating')
                : t('productDetail.postGuestComment')}
            </button>
          </form>
        </div>

        {/* Right Column: Live Review Feed */}
        <div className="lg:col-span-7" data-testid="reviews-list">
          {enrichedReviews.length === 0 ? (
            <div className="bg-surface border border-border rounded-2xl p-10 text-center animate-scale-in">
              <Sparkles size={24} className="mx-auto text-secondary mb-3 animate-float" />
              <h3 className="text-h3 mb-1">{t('productDetail.noCommentsYet')}</h3>
              <p className="text-small text-secondary">
                {t('productDetail.beFirstToShare', { name: productName })}
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {enrichedReviews.map(({ rev, sentiment }) => {
                const author =
                  rev.user?.fullName ||
                  rev.guestName ||
                  t('productDetail.guestCustomer');
                const isMember = Boolean(rev.user?.fullName || rev.userId);
                const dateStr = rev.createdAt
                  ? new Date(rev.createdAt).toLocaleDateString(
                      locale === 'vi' ? 'vi-VN' : 'en-US',
                      {
                        year: 'numeric',
                        month: 'short',
                        day: 'numeric',
                      }
                    )
                  : '';
                const labelText =
                  sentiment.label === 'POSITIVE'
                    ? t('ai.sentimentPositive')
                    : sentiment.label === 'NEGATIVE'
                    ? t('ai.sentimentNegative')
                    : t('ai.sentimentNeutral');

                return (
                  <article
                    key={rev.id}
                    data-testid="review-item"
                    className="bg-surface border border-border rounded-2xl p-5 md:p-6 transition-gpu duration-300 hover:-translate-y-0.5 hover:border-ink/30 hover:shadow-sm animate-slide-up"
                  >
                    <div className="flex items-start justify-between gap-4">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-small font-medium text-ink">
                            {author}
                          </span>
                          <span
                            className={`text-[10px] font-mono uppercase tracking-wider px-2 py-0.5 rounded-full ${
                              isMember
                                ? 'bg-ink/10 text-ink'
                                : 'bg-canvas border border-border text-secondary'
                            }`}
                          >
                            {rev.isVerified
                              ? t('productDetail.verifiedBuyer')
                              : isMember
                              ? t('productDetail.memberBadge')
                              : t('productDetail.guestBadge')}
                          </span>
                          <span
                            data-testid="review-sentiment-badge"
                            data-sentiment={sentiment.label}
                            className="text-[10px] font-mono uppercase tracking-wider px-2 py-0.5 rounded-full bg-canvas border border-border text-secondary"
                          >
                            AI: {labelText}
                          </span>
                        </div>

                        {typeof rev.rating === 'number' && rev.rating >= 1 && (
                          <div
                            className="flex items-center gap-1 mt-1.5"
                            data-testid="review-item-rating"
                          >
                            {[1, 2, 3, 4, 5].map((s) => (
                              <Star
                                key={s}
                                size={13}
                                className={
                                  s <= rev.rating ? 'fill-ink text-ink' : 'text-border'
                                }
                              />
                            ))}
                          </div>
                        )}
                      </div>

                      {dateStr && (
                        <time className="text-caption font-mono text-secondary shrink-0">
                          {dateStr}
                        </time>
                      )}
                    </div>

                    {rev.comment && (
                      <p className="text-small text-ink/90 mt-3 leading-relaxed">
                        {rev.comment}
                      </p>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </section>
  );
});

export default ProductReviewsSection;
