// Renders real, permission-approved founding-customer reviews into #reviews-list.
// Data source: /data/reviews.json — manually maintained by the team ONLY from
// Airtable "Founding Customers" records with Permission to Publish = yes.
// Empty array (launch state) -> honest placeholder + founding-program CTA.
// Never fabricate reviews. See SOP: itinerary-delivery-sop.md §9.
(function () {
  var el = document.getElementById('reviews-list');
  if (!el) return;

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  var fallback =
    '<p style="color:var(--color-text);line-height:1.7;max-width:560px;margin:0 auto;">Reviews coming soon — we only publish real reviews from customers who gave us permission, so this space stays empty until we\'ve earned them.</p>' +
    '<p style="margin-top:var(--space-md);"><a href="#founding" class="btn btn-primary">Be one of our first 10 founding customers →</a></p>';

  function stars(n) {
    n = Math.max(1, Math.min(5, parseInt(n, 10) || 5));
    var s = '';
    for (var i = 1; i <= 5; i++) s += i <= n ? '★' : '☆';
    return s;
  }

  fetch('/data/reviews.json', { cache: 'no-cache' })
    .then(function (r) { return r.ok ? r.json() : []; })
    .then(function (reviews) {
      if (!Array.isArray(reviews) || reviews.length === 0) { el.innerHTML = fallback; return; }
      el.innerHTML = reviews.map(function (rv) {
        var meta = [];
        if (rv.product === 'companion') meta.push('Shenzhen Companion');
        else if (rv.product === 'personalized') meta.push('Personalized Itinerary');
        if (rv.date) meta.push(esc(rv.date));
        return '<figure style="background:#fff;border:1px solid #e2e8f0;border-radius:16px;padding:var(--space-lg);margin:0 0 var(--space-md);text-align:left;box-shadow:0 2px 12px rgba(0,0,0,0.05);">' +
          '<div aria-label="' + esc(rv.rating) + ' out of 5 stars" style="color:#f59e0b;font-size:1.125rem;letter-spacing:2px;margin-bottom:8px;">' + stars(rv.rating) + '</div>' +
          '<blockquote style="margin:0 0 12px;color:var(--color-text);line-height:1.7;font-size:1rem;">“' + esc(rv.quote) + '”</blockquote>' +
          '<figcaption style="font-size:0.875rem;color:var(--color-text-light);"><strong style="color:var(--color-ink);">' + esc(rv.attribution || 'Founding customer') + '</strong>' +
          (meta.length ? ' · ' + meta.join(' · ') : '') + ' · Founding customer</figcaption>' +
          '</figure>';
      }).join('');
    })
    .catch(function () { el.innerHTML = fallback; });
})();
