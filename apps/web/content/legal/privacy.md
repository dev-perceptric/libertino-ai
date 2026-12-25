<!-- LEGAL REVIEW REQUIRED BEFORE PUBLIC LAUNCH -->
# Privacy

Last updated: December 25, 2026

Libertino is run by Perceptric LLC, doing business as Libertino. This page says what we keep, what we don't, and who sees what.

## Our promises

1. Your chats are stored only on your device, encrypted at rest in your browser.
2. Libertino's servers never store or log the text of your messages or the AI's replies.
3. When the chat shows **Sealed**, your messages are encrypted in your browser to sealed hardware run by Tinfoil. Only that hardware can open them. Libertino can't read them, and neither can Tinfoil. When it doesn't show Sealed, your message goes to an AI provider that keeps no data, which sees the text but not your account, email or IP address.
4. Sign-in is handled by Clerk, which keeps your email (or Google sign-in) for us. Libertino itself stores your account ID, your plan, daily usage counts, and safety counters that are not linked to any user.

## What this means in practice

- **Your chats.** They live in your browser's storage, encrypted with a key that your browser creates and that our code can't export. If you clear your browser data or use "Delete all chats on this device", they are gone for good. We can't recover them.
- **Your account.** Clerk keeps your email so you can sign in. We keep your Clerk account ID, your plan (Free or Pro), and how many messages and tokens you used each day.
- **Safety checks.** In a sealed chat your browser runs the check on sealed hardware too, and we never learn the result. In other chats and for pictures, when our check flags something we add one to a daily count for that category. These counts are not linked to you.
- **Your country.** Our network provider, Cloudflare, tells us which country a request comes from. We use it only to show crisis hotlines for your country. We don't read or store your IP address.
- **Payments.** Stripe handles card payments and NOWPayments handles crypto payments. They collect what they need to take the payment, under their own privacy policies. We never see your card number or your wallet. From us they get only a random checkout number, never your Libertino email or account ID. Their payment page may ask for an email for your receipt. We keep that number, which account it belongs to, the plan you bought, and when it renews or ends.

## AI providers

**Sealed chats.** Before sending anything, your browser checks cryptographic proof that Tinfoil's hardware is sealed and runs the code Tinfoil has published. Then it encrypts your message, the recent conversation and any voice note to that hardware. They pass through our server still encrypted. We can see that you sent a message, which model you picked, its size and how many tokens it used. We can't see what it says. If the proof doesn't check out, nothing is sent.

**Pictures.** Pictures you ask Libertino to make are not sealed. The description goes through our server to DeepInfra, which makes the picture. Our server checks both and keeps neither.

**Chats that don't show Sealed.** Your message, the recent conversation and our instructions to the model go to DeepInfra. If DeepInfra is down, they go to OpenRouter, which we set to use only providers that keep no data. Neither provider receives your email, your account ID or your IP address.

## Deleting your data

- To delete your chats, use "Delete all chats on this device" in the app, or clear your browser data.
- To delete your account, email support@libertino.chat from the address you signed in with. We delete your Clerk account, plan and usage counts.

## Contact

Questions about privacy: support@libertino.chat
