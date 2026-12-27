<!-- LEGAL REVIEW REQUIRED BEFORE PUBLIC LAUNCH -->
# Privacy

Last updated: December 27, 2026

Libertino is run by Perceptric LLC, doing business as Libertino. This page says what we keep, what we don't, and who sees what. It covers both parts of Libertino: the **studio**, where you make pictures, videos, voices and songs from your own AI chat, and our **private chat**.

## Our promises

1. Your private chats are stored only on your device, encrypted at rest in your browser.
2. Libertino's servers never store or log the text of your messages or the AI's replies, the words you give the studio, or the captions of your posts.
3. When the chat shows **Sealed**, your messages are encrypted in your browser to sealed hardware run by Tinfoil. Only that hardware can open them. Libertino can't read them, and neither can Tinfoil. When it doesn't show Sealed, your message goes to an AI provider that keeps no data, which sees the text but not your account, email or IP address.
4. Sign-in is handled by Clerk, which keeps your email (or Google sign-in) for us. Libertino itself stores your account ID, your plan, your credits, daily usage counts, your studio gallery, and safety counters that are not linked to any user.

## The studio

- **What you ask for.** Your words, and any picture, video or sound you use with them, go through our server to the AI model you choose. We reach most models through OpenRouter and a few through fal, and each request goes on to the company that runs the model. They don't receive your email, your account ID or your IP address from us. We set OpenRouter to use only providers that don't train on your work. Some models keep nothing at all, and the studio tells you which. The others may keep your request for a while under their own policies. We ask fal not to store requests and to delete finished files within an hour.
- **Your gallery.** Finished files, and files you upload, stay on our server for 30 days, and then we delete them. You can delete them sooner. Each file has a long, secret link so that your chat can show it, and anyone who has the link can open it. Next to each file we keep its type, the model, its price and the date, but not the words that made it.
- **Safety checks.** DeepInfra runs our check on your words and on small copies of the pictures and videos. We keep neither the words nor the copies.
- **The chat you use it from.** If you use Libertino in ChatGPT, Claude or another app, that company sees your conversation there, including what it sends to us and what we send back. Its own privacy policy applies.

## Posting to social networks

If you connect a social account, Post for Me handles the sign-in and sends your posts. It keeps your sign-in to that network, your account's name, and the captions and files you post. From us it gets a random reference instead of your email or account ID. We keep which plan you have, how many accounts each post went to, when it goes out, and which gallery files it uses. The network you post to also receives your post, and its own policy applies. When you disconnect an account, we ask Post for Me to end its access. If your plan ends, we cancel any scheduled posts and disconnect your accounts 30 days later.

## What this means in practice

- **Your private chats.** They live in your browser's storage, encrypted with a key that your browser creates and that our code can't export. If you clear your browser data or use "Delete all chats on this device", they are gone for good. We can't recover them.
- **Your account.** Clerk keeps your email so you can sign in. We keep your Clerk account ID, your plan, your credits and what they were used on, and how many messages and tokens you used each day.
- **Safety checks.** In a sealed chat your browser runs the check on sealed hardware too, and we never learn the result. In other chats and for pictures, when our check flags something we add one to a daily count for that category. These counts are not linked to you.
- **Your country.** Our network provider, Cloudflare, tells us which country a request comes from. We use it only to show crisis hotlines for your country. We don't read or store your IP address.
- **Payments.** Stripe handles card payments and NOWPayments handles crypto payments. They collect what they need to take the payment, under their own privacy policies. We never see your card number or your wallet. From us they get only a random checkout number, never your Libertino email or account ID. Their payment page may ask for an email for your receipt. We keep that number, which account it belongs to, what you bought, and when a plan renews or ends.

## AI providers in the private chat

**Sealed chats.** Before sending anything, your browser checks cryptographic proof that Tinfoil's hardware is sealed and runs the code Tinfoil has published. Then it encrypts your message, the recent conversation and any voice note to that hardware. They pass through our server still encrypted. We can see that you sent a message, which model you picked, its size and how many tokens it used. We can't see what it says. If the proof doesn't check out, nothing is sent.

**Pictures.** Pictures you ask the private chat to make are not sealed. The description goes through our server to DeepInfra, which makes the picture. Our server checks both and keeps neither.

**Chats that don't show Sealed.** Your message, the recent conversation and our instructions to the model go to DeepInfra. If DeepInfra is down, they go to OpenRouter, which we set to use only providers that keep no data. Neither provider receives your email, your account ID or your IP address.

## Deleting your data

- To delete your chats, use "Delete all chats on this device" in the app, or clear your browser data.
- To delete something from your studio gallery, press Delete under it.
- To disconnect a social account, use the studio page.
- To delete your account, email support@libertino.chat from the address you signed in with. We delete your Clerk account, plan, credits, gallery and usage counts, and disconnect your social accounts.

## Contact

Questions about privacy: support@libertino.chat
