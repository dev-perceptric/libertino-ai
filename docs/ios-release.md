# Releasing the iPhone app

The app is in `apps/mobile`. Its Expo project is `sayhallelujah/libertino`, and its bundle ID is `chat.libertino.app`. It goes out under the same Apple team as SayHallelujah.

## 1. Clerk (once)

In the [Clerk dashboard](https://dashboard.clerk.com), open Libertino's production instance:

1. **Native applications**: turn on the Native API. Nobody can log in from the app until it's on. Add an iOS app with the Apple team ID (`M6RAW57Q8T`) and the bundle ID.
2. On the same page, allow the redirect `libertino://sso-callback`, which brings people back to the app after Google.
3. **SSO connections**: add Apple. The app uses Apple's own login sheet, so the bundle ID is the part that matters.

## 2. The first build (once, on a Mac or any computer with Node)

Apple asks for a login and a code the first time, so this one needs a person:

```bash
cd apps/mobile
npx eas-cli build --platform ios --profile production --auto-submit
```

Say yes to making the certificate, the profile and the App Store Connect app. Later builds run without the questions. The finished build shows up in TestFlight.

## 3. App Store Connect (once)

1. Sign the **Paid Apps** agreement under Business, if SayHallelujah hasn't already needed it. Products don't load without it.
2. Add the four credit packs, the two plans and the address for Apple's notices. A script does it all, so you don't have to fill in the forms. Create an API key under **Users and Access → Integrations → App Store Connect API** with the **App Manager** role, download it to your Downloads folder, and run `node apps/mobile/scripts/app-store-setup.mjs`. The key stays on your computer. The packs are **consumables**:

| Product ID | Name | Price |
|---|---|---|
| `chat.libertino.credits.500` | 500 credits | $4.99 |
| `chat.libertino.credits.1000` | 1,000 credits | $9.99 |
| `chat.libertino.credits.2500` | 2,500 credits | $24.99 |
| `chat.libertino.credits.5000` | 5,000 credits | $49.99 |

The plans are **auto-renewable subscriptions** for one month, in the group "Libertino plans". Agency is level 1, so moving up from Creator starts right away:

| Product ID | Name | Price |
|---|---|---|
| `chat.libertino.plans.creator` | Creator | $28.99 a month |
| `chat.libertino.plans.agency` | Agency | $58.99 a month |

3. The script also sets the App Store Server Notifications address (version 2) for production and sandbox to `https://api.libertino.chat/billing/apple`. That takes credits back after a refund, and keeps plans up to date when they renew, change or end. You can see it under **App Information**.
4. The same script fills in the store listing (`apps/mobile/scripts/app-store-listing.mjs`): the words, pictures, categories, age rating, free price, countries, newest build, and the contact and notes for App Review. It leaves out mainland China, where Apple asks for a government license for AI apps. Run it again after changing the words or uploading a new build. Pictures with the same file name are kept, so delete the old ones in App Store Connect first if you want to replace them.
5. Apple keeps these steps for a person: checking the Paid Apps agreement and the EU trader question under **Business**, filling in **App Privacy**, adding the four packs and both plans to version 1.0.0, and pressing **Add for Review**. The app goes live by itself once Apple approves it.

Test purchases in TestFlight and App Review cost nothing but still make real things, so each account gets 1,000 test credits at most. A test plan renews once a day in TestFlight and stops by itself within about a week.

## 4. Check on a real iPhone

- Log in with Apple, Google and an email code
- Buy a pack, and close the app during a second purchase to see the credits arrive on the next start
- Choose Creator, connect an account and post, then move up to Agency and cancel
- Use "Restore my plan" after installing the app again
- Make a picture, a video, a voice and a song, then save and share one
- Upload a photo taken with the phone's camera
- Delete a test account

## Store listing

The words and the notes for review are in `apps/mobile/scripts/app-store-listing.mjs`, and the pictures are in `apps/mobile/store`.

**Privacy answers in App Store Connect:** email address, user ID, purchase history, and photos or videos and other user content, all for making the app work and linked to the person. No tracking.

**Logging in during review:** reviewers use Sign in with Apple and buy credits in Apple's sandbox, so they don't need a test account.
