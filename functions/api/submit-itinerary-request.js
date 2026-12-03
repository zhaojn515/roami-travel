// Cloudflare Pages Function: POST /api/submit-itinerary-request
// Receives the trip questionnaire from /plan/, saves it to the Airtable
// "Itinerary Requests" table (tblKc9DFmCO4gk2QI), notifies hello@roamitravel.com
// via Resend, and sends the submitter a confirmation email ("delivery within 24h").
//
// Env vars (Cloudflare Pages project roami-travel):
//   AIRTABLE_PAT, AIRTABLE_BASE_ID (existing), RESEND_API_KEY (existing)
//   AIRTABLE_ITINERARY_TABLE (optional override; defaults to "Itinerary Requests")
//   AIRTABLE_FOUNDING_TABLE (optional override; defaults to "Founding Customers")
//   FOUNDING_PROGRAM_LIMIT (optional override; defaults to 10)
//
// Founding Customer Program: if the buyer ticks "join founding customer program"
// on /plan/ (foundingProgram=true, product personalized/companion), we also claim
// a slot in the "Founding Customers" table (tblUBVw7HIktiQR8o). Rules:
//   - max FOUNDING_PROGRAM_LIMIT slots (non-Expired claims count)
//   - one claim per email (any status)
//   - claims are NOT proof of payment; the boss verifies the Creem order manually
// The itinerary record is always saved even if the founding claim fails; the
// response reports founding: {joined|duplicate|full|error} so the page can be honest.
//
// NOTE: modeled after functions/api/send-starter-kit.js (which is left untouched).

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const GROUP_TYPES = ['solo', 'couple', 'family-kids', 'elderly', 'friends', 'business'];
const BUDGETS = ['budget', 'moderate', 'premium'];
const PACES = ['packed', 'relaxed'];
const PRODUCTS = ['personalized', 'companion', 'unknown'];
const INTERESTS = ['Food & dining', 'Culture & history', 'Art & design', 'Shopping & markets', 'Tech & gadgets', 'Nature & parks', 'Nightlife', 'Photography', 'Family activities'];
const DIETARY = ['halal', 'vegetarian', 'vegan', 'allergies', 'none'];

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

function pickEnum(v, allowed, fallback) {
  return allowed.indexOf(v) >= 0 ? v : fallback;
}

function pickMulti(v, allowed) {
  if (!Array.isArray(v)) return [];
  return v.filter(function (x) { return allowed.indexOf(x) >= 0; }).slice(0, allowed.length);
}

// Validate + normalize the incoming payload. Returns { error } or { fields, data }.
export function buildRecord(data, nowIso) {
  const email = str(data.email, 254);
  if (!EMAIL_RE.test(email)) return { error: 'Invalid email' };

  const dateStart = str(data.dateStart, 10);
  const dateEnd = str(data.dateEnd, 10);
  if (!DATE_RE.test(dateStart) || !DATE_RE.test(dateEnd)) return { error: 'Invalid travel dates' };
  if (dateEnd < dateStart) return { error: 'End date before start date' };

  const hotel = str(data.hotel, 300);
  if (!hotel) return { error: 'Hotel location is required' };

  const groupSize = parseInt(data.groupSize, 10);
  if (!Number.isFinite(groupSize) || groupSize < 1 || groupSize > 50) return { error: 'Invalid group size' };

  const dayCount = Math.round((Date.parse(dateEnd) - Date.parse(dateStart)) / 86400000) + 1;

  const product = pickEnum(str(data.product, 20), PRODUCTS, 'unknown');
  const groupType = pickEnum(str(data.groupType, 20), GROUP_TYPES, 'couple');
  const budget = pickEnum(str(data.budget, 20), BUDGETS, 'moderate');
  const pace = pickEnum(str(data.pace, 20), PACES, 'relaxed');
  const interests = pickMulti(data.interests, INTERESTS);
  let dietary = pickMulti(data.dietary, DIETARY);
  if (dietary.length > 1) dietary = dietary.filter(function (d) { return d !== 'none'; });

  const fields = {
    'Email': email,
    'Product': product,
    'Travel Dates Start': dateStart,
    'Travel Dates End': dateEnd,
    'Trip Length': dayCount + (dayCount === 1 ? ' day' : ' days'),
    'Group Size': groupSize,
    'Group Type': groupType,
    'Hotel Location': hotel,
    'Pace': pace,
    'Budget Level': budget,
    'Status': 'New',
    'Submitted At': nowIso
  };

  const orderId = str(data.orderId, 100);
  if (orderId) fields['Creem Order ID'] = orderId;
  const arrival = str(data.arrival, 200);
  if (arrival) fields['Arrival Time'] = arrival;
  const departure = str(data.departure, 200);
  if (departure) fields['Departure Time'] = departure;
  if (interests.length) fields['Interests'] = interests;
  if (dietary.length) fields['Dietary Needs'] = dietary;
  const dietaryNotes = str(data.dietaryNotes, 1000);
  if (dietaryNotes) fields['Dietary Notes'] = dietaryNotes;
  const mustSee = str(data.mustSee, 2000);
  if (mustSee) fields['Must-see'] = mustSee;
  const mobility = str(data.mobility, 1000);
  if (mobility) fields['Mobility Notes'] = mobility;

  return { fields: fields };
}

// Pure helper: build the Founding Customers claim record from a validated
// itinerary payload. Returns { error } or { fields }. Playbook ($5) is not
// eligible; product must be personalized/companion.
export function buildFoundingRecord(data, itineraryFields, nowIso) {
  const product = itineraryFields['Product'];
  if (product !== 'personalized' && product !== 'companion') {
    return { error: 'Founding program is only for Personalized ($19) and Companion ($49)' };
  }
  const fields = {
    'Email': itineraryFields['Email'],
    'Product': product,
    'Status': 'Claimed',
    'Claimed At': nowIso
  };
  if (itineraryFields['Creem Order ID']) fields['Creem Order ID'] = itineraryFields['Creem Order ID'];
  return { fields: fields };
}

function airtableHeaders(env) {
  return { 'Authorization': `Bearer ${env.AIRTABLE_PAT}`, 'Content-Type': 'application/json' };
}

// Claim a founding-customer slot. Never throws; returns 'joined' | 'duplicate'
// | 'full' | 'ineligible' | 'error'.
export async function claimFoundingSlot(env, data, itineraryFields, nowIso) {
  const built = buildFoundingRecord(data, itineraryFields, nowIso);
  if (built.error) return 'ineligible';
  const table = encodeURIComponent(env.AIRTABLE_FOUNDING_TABLE || 'Founding Customers');
  const base = 'https://api.airtable.com/v0/' + env.AIRTABLE_BASE_ID + '/' + table;
  const limit = parseInt(env.FOUNDING_PROGRAM_LIMIT, 10) || 10;
  try {
    // One claim per email (any status — Expired claims are not re-claimable online;
    // the boss can re-open manually in Airtable if warranted).
    const dupFormula = "LOWER({Email})='" + itineraryFields['Email'].toLowerCase().replace(/'/g, "\\'") + "'";
    const dupRes = await fetch(base + '?filterByFormula=' + encodeURIComponent(dupFormula) + '&maxRecords=1&fields%5B%5D=Email', { headers: airtableHeaders(env) });
    if (!dupRes.ok) { console.error('Founding dup-check failed:', dupRes.status); return 'error'; }
    const dupJson = await dupRes.json();
    if (dupJson.records && dupJson.records.length > 0) return 'duplicate';

    // Capacity: count claims that still hold a slot (everything except Expired).
    const countFormula = "{Status}!='Expired'";
    let count = 0, offset = null;
    do {
      const url = base + '?filterByFormula=' + encodeURIComponent(countFormula) + '&fields%5B%5D=Status' + (offset ? '&offset=' + encodeURIComponent(offset) : '');
      const cRes = await fetch(url, { headers: airtableHeaders(env) });
      if (!cRes.ok) { console.error('Founding count failed:', cRes.status); return 'error'; }
      const cJson = await cRes.json();
      count += (cJson.records || []).length;
      offset = cJson.offset || null;
    } while (offset);
    if (count >= limit) return 'full';

    const createRes = await fetch(base, {
      method: 'POST', headers: airtableHeaders(env),
      body: JSON.stringify({ records: [{ fields: built.fields }], typecast: true })
    });
    if (!createRes.ok) { console.error('Founding create failed:', createRes.status, await createRes.text()); return 'error'; }
    return 'joined';
  } catch (e) {
    console.error('Founding claim error:', e);
    return 'error';
  }
}

function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function notificationHtml(fields, founding) {
  const rows = Object.keys(fields).map(function (k) {
    let v = fields[k];
    if (Array.isArray(v)) v = v.join(', ');
    return '<tr><td style="padding:6px 12px;border:1px solid #e2e8f0;font-weight:600;white-space:nowrap;">' + escapeHtml(k) + '</td><td style="padding:6px 12px;border:1px solid #e2e8f0;">' + escapeHtml(v) + '</td></tr>';
  }).join('');
  let foundingLine = '';
  if (founding === 'joined') foundingLine = '<p style="background:#ecfdf5;border:1px solid #a7f3d0;padding:10px 12px;border-radius:8px;"><strong>🎯 Founding Customer claim (50% back after review)</strong> — verify the Creem payment, then set Status → Verified Paid in the Founding Customers table. Refund only after Delivered + Review Received.</p>';
  else if (founding === 'duplicate') foundingLine = '<p style="color:#b45309;">Founding program: this email already has a claim — no new slot created.</p>';
  else if (founding === 'full') foundingLine = '<p style="color:#b45309;">Founding program: all slots taken — buyer was told the program is full.</p>';
  else if (founding === 'error') foundingLine = '<p style="color:#b91c1c;">⚠️ Founding claim FAILED to save — check the Founding Customers table manually; buyer opted in.</p>';
  return '<h2>New itinerary request</h2>' + foundingLine +
    '<p>Product: <strong>' + escapeHtml(fields['Product']) + '</strong> · Submitted ' + escapeHtml(fields['Submitted At']) + '</p>' +
    '<table style="border-collapse:collapse;font-family:sans-serif;font-size:14px;">' + rows + '</table>' +
    '<p style="color:#666;font-size:13px;">Deliver within 24h. Full record in Airtable → Itinerary Requests. Automated notification from roamitravel.com.</p>';
}

function confirmationHtml(fields, founding) {
  let foundingBlock = '';
  if (founding === 'joined') {
    foundingBlock = '<div style="background:#ecfdf5;border:1px solid #a7f3d0;border-radius:10px;padding:12px 14px;margin:16px 0;">' +
      '<p style="margin:0 0 6px;"><strong>You\'re in the Founding Customer Program 🎉</strong></p>' +
      '<p style="margin:0;font-size:14px;line-height:1.6;">After your itinerary is delivered, we\'ll email you a short feedback link. Leave your honest review (any rating — criticism welcome) and we\'ll refund <strong>50% of what you paid</strong> to your original payment method within 48 hours. One claim per customer.</p></div>';
  } else if (founding === 'duplicate') {
    foundingBlock = '<p style="font-size:14px;color:#64748b;">Note: this email already has a Founding Customer claim — the program is limited to one claim per customer, so no new slot was created.</p>';
  } else if (founding === 'full') {
    foundingBlock = '<p style="font-size:14px;color:#64748b;">Note: all Founding Customer slots have been claimed, so we couldn\'t add you to the 50%-back program. Your itinerary order is unaffected — sorry about that!</p>';
  } else if (founding === 'error') {
    foundingBlock = '<p style="font-size:14px;color:#64748b;">Note: we couldn\'t register your Founding Customer claim automatically. Reply to this email and we\'ll sort it out manually.</p>';
  }
  return '<div style="font-family:sans-serif;max-width:560px;margin:0 auto;color:#0b1220;">' +
    '<h2 style="color:#0f766e;">We\'ve got your trip details!</h2>' +
    '<p>Thanks — our Shenzhen team is now building your personalized day-by-day itinerary.</p>' +
    '<ul>' +
    '<li><strong>Dates:</strong> ' + escapeHtml(fields['Travel Dates Start']) + ' → ' + escapeHtml(fields['Travel Dates End']) + ' (' + escapeHtml(fields['Trip Length']) + ')</li>' +
    '<li><strong>Group:</strong> ' + escapeHtml(fields['Group Size']) + ' · ' + escapeHtml(fields['Group Type']) + '</li>' +
    '<li><strong>Based near:</strong> ' + escapeHtml(fields['Hotel Location']) + '</li>' +
    '</ul>' +
    '<p><strong>What happens next:</strong></p>' +
    '<ol>' +
    '<li>We deliver your live itinerary to this email <strong>within 24 hours</strong>. If we can\'t, you\'re eligible for a full refund (see Terms).</li>' +
    '<li>Review it and reply with any changes — <strong>1 round of revisions is included</strong>.</li>' +
    '</ol>' +
    '<p>Need to add something? Just reply to this email.</p>' + foundingBlock +
    '<p style="color:#64748b;font-size:13px;">Roami Travel · <a href="https://roamitravel.com">roamitravel.com</a> · hello@roamitravel.com</p>' +
    '</div>';
}

export async function onRequest(context) {
  const { request, env } = context;

  if (request.method !== 'POST') {
    return json({ error: 'Method not allowed' }, 405);
  }

  try {
    let data;
    const contentType = request.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      data = await request.json();
    } else {
      const formData = await request.formData();
      data = {};
      for (const [k, v] of formData.entries()) {
        if (k === 'interests' || k === 'dietary') {
          data[k] = data[k] || [];
          data[k].push(v);
        } else {
          data[k] = v;
        }
      }
    }

    const built = buildRecord(data, new Date().toISOString());
    if (built.error) return json({ error: built.error }, 400);
    const fields = built.fields;

    // 1. Save to Airtable (source of truth — if this fails, tell the user to retry/email)
    const table = encodeURIComponent(env.AIRTABLE_ITINERARY_TABLE || 'Itinerary Requests');
    const airtableResponse = await fetch('https://api.airtable.com/v0/' + env.AIRTABLE_BASE_ID + '/' + table, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${env.AIRTABLE_PAT}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ records: [{ fields: fields }], typecast: true })
    });

    if (!airtableResponse.ok) {
      const errorText = await airtableResponse.text();
      console.error('Airtable error:', airtableResponse.status, errorText);
      return json({ error: 'Could not save your request. Please try again or email hello@roamitravel.com.' }, 502);
    }

    // 1b. Founding Customer Program claim (opt-in checkbox on /plan/).
    // Best-effort: the itinerary record above is the source of truth and is
    // already saved; a failed claim is surfaced honestly in response + emails.
    let founding = null;
    const wantsFounding = data.foundingProgram === true || data.foundingProgram === 'true' || data.foundingProgram === 'on' || data.foundingProgram === '1';
    if (wantsFounding) {
      founding = await claimFoundingSlot(env, data, fields, new Date().toISOString());
    }

    // 2. Emails via Resend (best-effort: record is already saved)
    let emailsSent = { notify: false, confirm: false };
    if (env.RESEND_API_KEY) {
      const sendEmail = async function (to, subject, html) {
        const res = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${env.RESEND_API_KEY}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            from: 'Roami Travel <noreply@roamitravel.com>',
            to: to,
            subject: subject,
            html: html
          })
        });
        if (!res.ok) console.error('Resend error:', res.status, await res.text());
        return res.ok;
      };

      try {
        emailsSent.notify = await sendEmail(
          'hello@roamitravel.com',
          'New itinerary request (' + fields['Product'] + ') - ' + fields['Email'] + (founding === 'joined' ? ' [FOUNDING]' : ''),
          notificationHtml(fields, founding)
        );
      } catch (e) { console.error('Notify email failed:', e); }

      try {
        emailsSent.confirm = await sendEmail(
          fields['Email'],
          'Your Shenzhen itinerary is being built — delivery within 24h',
          confirmationHtml(fields, founding)
        );
      } catch (e) { console.error('Confirmation email failed:', e); }
    } else {
      console.warn('RESEND_API_KEY not set — skipping emails');
    }

    const result = { success: true, emailsSent: emailsSent };
    if (founding) result.founding = founding;
    return json(result);
  } catch (error) {
    console.error('Error:', error);
    return json({ error: 'Internal server error' }, 500);
  }
}
