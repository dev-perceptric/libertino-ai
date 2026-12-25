<!-- LEGAL REVIEW REQUIRED BEFORE PUBLIC LAUNCH -->
# Privacy

Last updated: December 17, 2026

Libertino is run by Perceptric LLC, doing business as Libertino. This page says what we keep, what we don't, and who sees what.

## Our promises

1. Your chats are stored only on your device, encrypted at rest in your browser.
2. Libertino's servers never store or log the text of your messages or the AI's replies.
3. To answer you, your message is sent to an AI provider that keeps no data: DeepInfra, with OpenRouter as a backup that routes only to zero-data-retention providers. The provider sees the message text but not your account, email or IP address.
4. Sign-in is handled by Clerk, which keeps your email (or Google sign-in) for us. Libertino itself stores your account ID, your plan, daily usage counts, and safety counters that are not linked to any user.

## What this means in practice

- **Your chats.** They live in your browser's storage, encrypted with a key that your browser creates and that our code can't export. If you clear your browser data or use "Delete all chats on this device", they are gone for good. We can't recover them.
- **Your account.** Clerk keeps your email so you can sign in. We keep your Clerk account ID, your plan (Free or Pro), and how many messages and tokens you used each day.
- **Safety counters.** When our safety check flags a message, we add one to a daily count for that category. These counts are not linked to you.
- **Your country.** Our network provider, Cloudflare, tells us which country a request comes from. We use it only to show crisis hotlines for your country. We don't read or store your IP address.
- **Payments.** Stripe handles card payments and NOWPayments handles crypto payments. They collect what they need to take the payment, under their own privacy policies. We never see your card number or your wallet. From us they get only a random checkout number, never your Libertino email or account ID. Their payment page may ask for an email for your receipt. We keep that number, which account it belongs to, the plan you bought, and when it renews or ends.

## AI providers

Your message, the recent conversation and our instructions to the model go to DeepInfra. If DeepInfra is down, they go to OpenRouter, which we set to use only providers that keep no data. Neither provider receives your email, your account ID or your IP address.

## Deleting your data

- To delete your chats, use "Delete all chats on this device" in the app, or clear your browser data.
- To delete your account, email support@libertino.chat from the address you signed in with. We delete your Clerk account, plan and usage counts.

## Contact

Questions about privacy: support@libertino.chat
