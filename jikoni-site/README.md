# Jikoni — deployment & M-Pesa setup

This is a standalone site (not a claude.ai artifact) because it needs to
make real network calls to Safaricom, which the artifact sandbox blocks.

## 1. Test in sandbox mode first (free, no real money)

1. Go to https://developer.safaricom.co.ke and create a free account.
2. Under "My Apps", create a new app. Enable the "Lipa Na M-Pesa Sandbox" product.
3. Copy the app's **Consumer Key** and **Consumer Secret**.
4. Copy `.env.example` to `.env` and paste your keys into `CONSUMER_KEY` and
   `CONSUMER_SECRET`. Leave `SHORTCODE` and `PASSKEY` as the sandbox defaults
   already filled in — these are Safaricom's own shared public test values,
   the same ones every developer uses in sandbox mode.

## 2. Deploy to Render (free tier)

1. Put this folder in a GitHub repo (Render deploys from GitHub).
2. Go to https://render.com, sign up, click "New +" -> "Web Service".
3. Connect your GitHub repo.
4. Settings: Build command `npm install`, Start command `npm start`.
5. Under "Environment", add every variable from `.env.example` (use your
   real CONSUMER_KEY/SECRET; leave SHORTCODE/PASSKEY as the sandbox values
   for now).
6. Deploy. Render gives you a URL like `https://jikoni-xyz.onrender.com`.
7. Go back into Environment variables and set `CALLBACK_URL` to
   `https://jikoni-xyz.onrender.com/api/callback` (your real Render URL),
   then redeploy so the new value takes effect.

## 3. Test the sandbox payment

Safaricom's sandbox only accepts specific test phone numbers (check their
docs for the current test MSISDN — it's listed on the Daraja "Lipa Na
M-Pesa Online" sandbox page) and doesn't deduct real money. Use that number
on your deployed site and confirm you see "Payment confirmed" and the
recipes unlock.

## 4. Go live with real payments

1. Register a Till Number: open the M-Pesa app -> Lipa na M-Pesa -> Buy Goods,
   or visit a Safaricom shop. You'll need your ID and basic business details.
   (Pochi la Biashara is a faster alternative for individual sellers, but
   check Safaricom's current docs on whether it supports Daraja STK Push —
   this changes from time to time.)
2. Once approved, go back to developer.safaricom.co.ke and apply to go live
   — this links your app to your real Till Number and issues production
   CONSUMER_KEY, CONSUMER_SECRET, SHORTCODE, and PASSKEY.
3. In Render's Environment settings, replace the sandbox values with your
   production ones, and set `MPESA_ENV=production`.
4. Redeploy. Real KES 300 charges now go to your Till.

## Known limitations of this MVP

- **Payments are stored in memory.** If the server restarts (Render's free
  tier sleeps after inactivity and restarts on the next visit), anyone
  mid-payment at that exact moment could lose their session, and all
  previously-paid access tokens are forgotten. For anything beyond testing,
  swap the `payments` / `accessTokens` objects in `server.js` for a real
  database — even a free-tier Postgres instance on Render works well. Ask
  me and I can wire that in.
- **One device, one unlock.** The access token is saved in that browser's
  `localStorage`, so it doesn't follow a user to a new phone. If you want
  access tied to a phone number instead (so someone can restore access on
  a new device), that also needs a small database.
- **No refund path.** Think through your refund/support policy before
  charging real money — M-Pesa payments aren't automatically reversible.
