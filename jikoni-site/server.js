// Jikoni backend: serves the site and handles the M-Pesa (Daraja) STK Push paywall.
//
// Flow:
//   1. Visitor enters phone number -> POST /api/stkpush -> Safaricom sends them
//      a PIN prompt on their phone.
//   2. Visitor's phone confirms -> Safaricom calls POST /api/callback (this server)
//      with the real result. We only ever mark a payment "paid" from this callback,
//      never from anything the browser claims.
//   3. Frontend polls GET /api/status/:checkoutRequestId until it sees "paid",
//      then unlocks the recipes and remembers an access token in the visitor's
//      browser so they don't have to pay again on that device.
//
// IMPORTANT: this uses an in-memory store (a plain JS object) for simplicity.
// It resets whenever the server restarts, which on Render's free tier can
// happen after periods of inactivity. For a real launch, swap `payments` and
// `accessTokens` below for a small database (e.g. a free tier of Postgres,
// or even a single SQLite file) so paid access survives restarts.

require('dotenv').config();
const express = require('express');
const axios = require('axios');
const path = require('path');
const crypto = require('crypto');

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const {
  CONSUMER_KEY,
  CONSUMER_SECRET,
  SHORTCODE = '174379',       // Safaricom's public sandbox test shortcode
  PASSKEY,                     // sandbox passkey is public; see .env.example
  CALLBACK_URL,                // must be a public https URL, e.g. your Render URL + /api/callback
  MPESA_ENV = 'sandbox',       // 'sandbox' or 'production'
  PRICE_KES = '300',
  PORT = 3000,
} = process.env;

const BASE_URL = MPESA_ENV === 'production'
  ? 'https://api.safaricom.co.ke'
  : 'https://sandbox.safaricom.co.ke';

// checkoutRequestId -> { status: 'pending' | 'paid' | 'failed', phone, token }
const payments = {};
// accessToken -> true (anyone holding one of these has paid)
const accessTokens = {};

function timestamp() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return (
    d.getFullYear().toString() +
    pad(d.getMonth() + 1) +
    pad(d.getDate()) +
    pad(d.getHours()) +
    pad(d.getMinutes()) +
    pad(d.getSeconds())
  );
}

async function getAccessToken() {
  const auth = Buffer.from(`${CONSUMER_KEY}:${CONSUMER_SECRET}`).toString('base64');
  const res = await axios.get(`${BASE_URL}/oauth/v1/generate?grant_type=client_credentials`, {
    headers: { Authorization: `Basic ${auth}` },
  });
  return res.data.access_token;
}

// Normalizes a Kenyan number to the 2547XXXXXXXX / 2541XXXXXXXX format Daraja needs.
function normalizePhone(raw) {
  let p = raw.replace(/\s|-/g, '');
  if (p.startsWith('+')) p = p.slice(1);
  if (p.startsWith('0')) p = '254' + p.slice(1);
  if (p.startsWith('7') || p.startsWith('1')) p = '254' + p;
  return p;
}

app.post('/api/stkpush', async (req, res) => {
  try {
    const { phone } = req.body;
    if (!phone) return res.status(400).json({ error: 'Phone number is required.' });

    const phoneFormatted = normalizePhone(phone);
    if (!/^254(7|1)\d{8}$/.test(phoneFormatted)) {
      return res.status(400).json({ error: 'Enter a valid Safaricom number, e.g. 07XXXXXXXX.' });
    }

    const token = await getAccessToken();
    const ts = timestamp();
    const password = Buffer.from(`${SHORTCODE}${PASSKEY}${ts}`).toString('base64');

    const stkRes = await axios.post(
      `${BASE_URL}/mpesa/stkpush/v1/processrequest`,
      {
        BusinessShortCode: SHORTCODE,
        Password: password,
        Timestamp: ts,
        TransactionType: 'CustomerPayBillOnline',
        Amount: PRICE_KES,
        PartyA: phoneFormatted,
        PartyB: SHORTCODE,
        PhoneNumber: phoneFormatted,
        CallBackURL: CALLBACK_URL,
        AccountReference: 'Jikoni',
        TransactionDesc: 'Jikoni recipe access',
      },
      { headers: { Authorization: `Bearer ${token}` } }
    );

    const checkoutRequestId = stkRes.data.CheckoutRequestID;
    payments[checkoutRequestId] = { status: 'pending', phone: phoneFormatted };

    res.json({ checkoutRequestId, message: 'Check your phone and enter your M-Pesa PIN.' });
  } catch (err) {
    console.error('STK push failed:', err.response?.data || err.message);
    res.status(500).json({ error: 'Could not start the M-Pesa prompt. Please try again.' });
  }
});

// Safaricom calls this URL directly. Never trust a payment confirmation from
// anywhere else, including the browser.
app.post('/api/callback', (req, res) => {
  const body = req.body?.Body?.stkCallback;
  if (!body) return res.sendStatus(400);

  const { CheckoutRequestID, ResultCode } = body;
  const record = payments[CheckoutRequestID];
  if (!record) return res.sendStatus(200); // unknown request, acknowledge and ignore

  if (ResultCode === 0) {
    const token = crypto.randomBytes(16).toString('hex');
    accessTokens[token] = true;
    record.status = 'paid';
    record.token = token;
  } else {
    record.status = 'failed';
  }

  res.sendStatus(200); // Safaricom just needs a 200; it does not read the body
});

app.get('/api/status/:checkoutRequestId', (req, res) => {
  const record = payments[req.params.checkoutRequestId];
  if (!record) return res.status(404).json({ status: 'unknown' });
  res.json({ status: record.status, token: record.status === 'paid' ? record.token : undefined });
});

// Frontend calls this on load with whatever token it has saved, to check
// whether this visitor has already paid on this device.
app.post('/api/verify-token', (req, res) => {
  const { token } = req.body;
  res.json({ valid: !!token && !!accessTokens[token] });
});

app.get('/healthz', (req, res) => res.send('ok'));

app.listen(PORT, () => console.log(`Jikoni running on port ${PORT}`));
