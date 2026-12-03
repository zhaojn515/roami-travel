// Cloudflare Pages Function: POST /api/submit-feedback
// Receives the Founding Customer feedback form from /feedback/, matches the
// claim in Airtable "Founding Customers" (tblUBVw7HIktiQR8o) by email
// (+ optional Creem Order ID), updates the record with the review, and
// notifies hello@roamitravel.com via Resend so the boss can issue the 50%
// Creem partial refund. NO refund happens here — refunds are always manual.
//
// Env vars (Cloudflare Pages project roami-travel):
//   AIRTABLE_PAT, AIRTABLE_BASE_ID, RESEND_API_KEY (all existing)
//   AIRTABLE_FOUNDING_TABLE (optional override; defaults to "Founding Customers")
//
// Anti-abuse / integrity:
//   - record must exist (claim came from /plan/ opt-in)
//   - one review per claim (reject if Review Text already present)
//   - boss must have verified payment (Status past Claimed) before the review
//     counts toward a refund; reviews on unverified claims are still stored
//     but flagged in the notification email
//   - refund eligibility (Delivered + Review Received) is enforced by the SOP,
//     not by this function — the boss checks the table before refunding.

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PERMISSIONS = ['yes', 'no'];

function json(body, status) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: { 'Content-Type': 'application/json' }
  });
}

function str(v, max) {
  if (typeof v !== 'string') return '';
  return v.trim().slice(0, max || 500);
}

// Validate + normalize. Returns { error } or { email, orderId, fields }.
export function buildFeedback(data, nowIso) {
  const email = str(data.email, 254);
  if (!EMAIL_RE.test(email)) return { error: 'Invalid email' };

  const rating = parseInt(data.rating, 10);
  if (!Number.isFinite(rating) || rating < 1 || rating > 5) return { error: 'Please choose a rating from 1 to 5' };

  const text = str(data.review, 5000);
  if (text.length < 20) return { error: 'Please write at least a couple of sentences (20+ characters) — honest detail helps us most' };

  const permission = PERMISSIONS.indexOf(str(data.permission, 5)) >= 0 ? str(data.permission, 5) : null;
  if (!permission) return { error: 'Please tell us whether we may quote your review' };

  const attribution = str(data.attribution, 100);

  const fields = {
    'Review Text': text,
    'Review Rating': rating,
    'Permission to Publish': permission,
    'Status': 'Review Received',
    'Review Received At': nowIso
  };
  if (attribution) fields['Attribution'] = attribution;

  return { email: email, orderId: str(data.orderId, 100), fields: fields };
}

function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function feedbackNotificationHtml(email, rec, fields, flags) {
  const rows = [
    ['Email', email],
    ['Product', rec.fields['Product']],
    ['Creem Order ID', rec.fields['Creem Order ID'] || '(not on file — verify in Creem)'],
    ['Paid Amount', rec.fields['Paid Amount'] != null ? '$' + rec.fields['Paid Amount'] : '(not verified yet)'],
    ['Status before review', rec.fields['Status'] || '(none)'],
    ['Rating', fields['Review Rating'] + ' / 5'],
    ['Permission to publish', fields['Permission to Publish']],
    ['Attribution', fields['Attribution'] || '(not given)']
  ].map(function (r) {
    return '<tr><td style="padding:6px 12px;border:1px solid #e2e8f0;font-weight:600;white-space:nowrap;">' + escapeHtml(r[0]) + '</td><td style="padding:6px 12px;border:1px solid #e2e8f0;">' + escapeHtml(r[1]) + '</td></tr>';
  }).join('');
  const flagHtml = flags.map(function (f) {
    return '<p style="background:#fffbeb;border:1px solid #fde68a;padding:8px 12px;border-radius:8px;color:#92400e;">⚠️ ' + escapeHtml(f) + '</p>';
  }).join('');
  return '<h2>Founding customer review received</h2>' + flagHtml +
    '<table style="border-collapse:collapse;font-family:sans-serif;font-size:14px;">' + rows + '</table>' +
    '<h3>Review (verbatim)</h3><blockquote style="border-left:3px solid #0f766e;margin:8px 0;padding:8px 14px;background:#f8fafc;">' + escapeHtml(fields['Review Text']) + '</blockquote>' +
    '<p><strong>Next steps (manual):</strong> verify the Creem order → confirm itinerary was delivered → issue a 50% partial refund in Creem → set Status=Refunded + Refund Amount + Refunded At in Airtable. If Permission=yes, the quote may be added to /data/reviews.json (see SOP §9).</p>' +
    '<p style="color:#666;font-size:13px;">Automated notification from roamitravel.com · full record in Airtable → Founding Customers.</p>';
}

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  try {
    let data;
    const contentType = request.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      data = await request.json();
    } else {
      const formData = await request.formData();
      data = {};
      for (const [k, v] of formData.entries()) data[k] = v;
    }

    const nowIso = new Date().toISOString();
    const built = buildFeedback(data, nowIso);
    if (built.error) return json({ error: built.error }, 400);

    const table = encodeURIComponent(env.AIRTABLE_FOUNDING_TABLE || 'Founding Customers');
    const base = 'https://api.airtable.com/v0/' + env.AIRTABLE_BASE_ID + '/' + table;
    const headers = { 'Authorization': `Bearer ${env.AIRTABLE_PAT}`, 'Content-Type': 'application/json' };

    // Match claim by email (case-insensitive)
    const formula = "LOWER({Email})='" + built.email.toLowerCase().replace(/'/g, "\\'") + "'";
    const findRes = await fetch(base + '?filterByFormula=' + encodeURIComponent(formula) + '&maxRecords=5', { headers: headers });
    if (!findRes.ok) {
      console.error('Airtable lookup error:', findRes.status, await findRes.text());
      return json({ error: 'Could not look up your claim right now. Please try again, or email hello@roamitravel.com.' }, 502);
    }
    const found = await findRes.json();
    let records = found.records || [];
    // If an order id was given and matches one record, prefer it
    if (built.orderId && records.length > 1) {
      const exact = records.filter(function (r) { return (r.fields['Creem Order ID'] || '') === built.orderId; });
      if (exact.length) records = exact;
    }
    if (!records.length) {
      return json({ error: 'We couldn\'t find a Founding Customer claim for this email. Use the same email you ordered with — or email hello@roamitravel.com and we\'ll sort it out.' }, 404);
    }
    const rec = records[0];

    if (rec.fields['Review Text']) {
      return json({ error: 'We already received a review for this claim (one review per customer). Want to add something? Just reply to your delivery email or write to hello@roamitravel.com.' }, 409);
    }
    if (rec.fields['Status'] === 'Expired') {
      return json({ error: 'This founding claim has expired. Email hello@roamitravel.com if you think that\'s a mistake.' }, 409);
    }

    const flags = [];
    if (rec.fields['Status'] === 'Claimed' || !rec.fields['Paid Amount']) {
      flags.push('Payment not yet verified for this claim — verify the Creem order BEFORE refunding.');
    }
    if (!rec.fields['Delivered At'] && rec.fields['Status'] !== 'Delivered') {
      flags.push('Delivery not marked yet — confirm the itinerary was delivered BEFORE refunding.');
    }

    const updateRes = await fetch(base + '/' + rec.id, {
      method: 'PATCH', headers: headers,
      body: JSON.stringify({ fields: built.fields, typecast: true })
    });
    if (!updateRes.ok) {
      console.error('Airtable update error:', updateRes.status, await updateRes.text());
      return json({ error: 'Could not save your review. Please try again or email hello@roamitravel.com.' }, 502);
    }

    // Notify boss (best-effort; record is already saved)
    let notifySent = false;
    if (env.RESEND_API_KEY) {
      try {
        const res = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: { 'Authorization': `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            from: 'Roami Travel <noreply@roamitravel.com>',
            to: 'hello@roamitravel.com',
            subject: '[FOUNDING] Review received (' + (rec.fields['Product'] || '?') + ', ' + built.fields['Review Rating'] + '/5) - ' + built.email + (flags.length ? ' ⚠️' : ''),
            html: feedbackNotificationHtml(built.email, rec, built.fields, flags)
          })
        });
        notifySent = res.ok;
        if (!res.ok) console.error('Resend error:', res.status, await res.text());
      } catch (e) { console.error('Notify email failed:', e); }
    } else {
      console.warn('RESEND_API_KEY not set — skipping notification');
    }

    return json({ success: true, notifySent: notifySent });
  } catch (error) {
    console.error('Error:', error);
    return json({ error: 'Internal server error' }, 500);
  }
}
