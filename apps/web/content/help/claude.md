---
title: Edit and Post Videos With Libertino in Claude
desc: Connect Libertino to Claude, then trim, join and caption your own videos and post them to your social pages, all by asking.
checked: 2026-12-30
---
With Libertino connected, you can ask Claude to cut your videos, add captions and share the finished ones on your social pages. This guide takes you from connecting it to your first post, and there's help near the end if something gets stuck.

## What you'll need

- **A Libertino account.** It's free to create at [app.libertino.chat](https://app.libertino.chat).
- **Credits or a monthly plan.** Bringing in files and editing open up once you've added credits, from $5, or started a plan. One credit is one US cent.
- **The Creator or Agency plan, if you'd like to post.** Creator is $29 a month for 5 social accounts, and Agency is $59 a month for 30.

## Connect Libertino to Claude

A connector is a link that lets Claude use another service for you. You only need to set it up once.

1. Open [Connectors in Claude](https://claude.ai/customize/connectors) and search for Libertino.
2. Open its page and choose the button to connect.
3. Sign in with your Libertino account, and allow the connection when you're asked.

If you can't find it in the list, you can add it by hand. Choose to add a custom connector, then paste this address:

```prompt
https://api.libertino.chat/mcp/social
```

To check that it works, ask Claude, "How many Libertino credits do I have?" You should see your balance.

## Connect your social pages

You can skip this part if you only want to edit. For posting, open the [Social page](https://app.libertino.chat/studio/social) in Libertino and connect each account there. For most networks you sign in on the network's own page, so your password never goes through the chat.

Libertino can post to Instagram, TikTok, YouTube, Facebook, X, Threads, LinkedIn, Pinterest and Bluesky.

## Bring in a video

Claude needs a public link that leads straight to your file. If your video is on your phone or computer, it's usually easier to add it in [your studio](https://app.libertino.chat/studio) first, because Claude can then find it in your gallery.

```prompt
Show me the newest videos in my Libertino gallery.
```

Files can be up to 200 MB. These types work:

- **Videos:** MP4, MOV and WebM
- **Pictures:** PNG, JPEG, WebP and GIF
- **Sound:** MP3, WAV, OGG, FLAC and M4A

## Edit your video

Tell Claude what you'd like in your own words. It helps to mention the length and the shape, so the first version comes out close to what you had in mind.

```prompt
Take my newest video, keep the first 15 seconds, make it 9:16 and add captions.
```

```prompt
Join my last three clips with a crossfade. Put the song from my gallery under them, and keep it low.
```

Here's what you can ask for:

- Trim a clip, or change its speed from half to double
- Join up to 20 clips and pictures, with a cut, a crossfade or a fade
- Change the shape to 16:9, 9:16, 1:1 or 4:5
- Add your own voiceover and music, which gets softer when someone speaks
- Add captions, either written by ear or from your own lines
- Save one moment as a picture, which is handy for a cover

A finished edit can be up to 10 minutes long, in 720p or 1080p. There's one caption style, and it doesn't do moving titles or stickers, so you may want another app for those. Our [video editor page](/tools/video-editor) has more tips.

## Get the words from a video

You can also ask for a transcript, which is everything that's said, written down with the time of each word.

```prompt
Write down what's said in my newest video, then pick the best 20 seconds for a short clip.
```

## Post it, or schedule it

Before each post, Claude is told to show you the caption, the accounts and the time, and to wait for your yes. Take a moment to read them, because a public post can't be taken back from the chat.

```prompt
Schedule my newest video to Instagram and TikTok for tomorrow at 9 in the morning, my time. Show me the caption first.
```

A few things are good to know before you plan ahead:

- Instagram, TikTok and Pinterest need a picture or a video, and YouTube needs a video.
- You can schedule up to 90 days ahead. A post with a file has to go out before that file is deleted, which is 30 days after it was added or made.
- Creator comes with 500 posts a month, and Agency comes with 3,000. One post on three accounts counts as three.
- You can cancel a scheduled post until it goes out. After that, you'd delete it on the network itself.

## See how your posts are doing

```prompt
How did my last five Instagram posts do? Which one got the most likes?
```

You'll see the numbers each network shares, such as views, likes and comments. Some take up to two days to appear, so a new post may look empty at first.

## What it costs

| What you do | Cost |
|---|---|
| Connect Libertino and look through your gallery | Free |
| Trim, join, resize, or add your own captions | Free once you've added credits or have a plan |
| Captions written by ear, or a transcript | About 1 credit a minute |
| Post, schedule and see your numbers | Part of the Creator and Agency plans |

If an edit or a transcript fails, its credits go back to your balance on their own.

## Everything Claude can do here

This connector has 12 tools. A tool is one job that Claude can ask Libertino to do. You don't need to remember their names, but they're useful to know when Claude asks for permission.

| Tool | What it does |
|---|---|
| Bring in a file | Adds a file from a link to your gallery |
| See what you made | Lists the files in your gallery |
| Check on a creation | Tells you if an edit is ready |
| Edit a video | Trims, joins, reshapes, and adds sound and captions |
| Take a picture from a video | Saves one moment as a picture |
| Write down what is said | Makes a transcript |
| See your credits | Shows your balance |
| See your social pages | Lists your connected accounts and the posts you have left |
| Post to social pages | Posts now or at a time you choose |
| See your posts | Lists what's scheduled and what went out |
| Cancel a scheduled post | Stops a post before it goes out |
| See how posts are doing | Shows views, likes and comments |

This connector works with files you already have. It doesn't create pictures, videos or sound with AI.

## If something isn't working

**The sign-in doesn't finish.** Disconnect Libertino in Claude and connect it again. If it still stops partway, email us and we'll look into it with you.

**Claude doesn't use Libertino.** Press the plus button in the message box, look under Connectors and check that Libertino is on. Starting your message with "Use Libertino" helps too.

**A link can't be opened.** It's easy to paste a sharing page from a service like Google Drive, which shows the file inside a web page. Libertino needs a link to the file itself, so adding the file in your studio is often quicker.

**It says this opens up once credits have been added.** Add credits on your [credits page](https://app.libertino.chat/studio/credits), then ask Claude again.

**An edit seems slow.** Longer videos can take a few minutes. Ask Claude to check on it before you start it again.

**A post didn't go out.** Ask Claude to list your posts, because it shows what the network said. A caption that's too long is a common reason, and X allows about 280 characters.

## For admins

If you look after Claude for a team, an Owner adds Libertino once and each person then connects their own account.

1. In Claude, open **Organization settings**, then **Connectors**, and choose **Browse connectors**.
2. Select Libertino and add it to your team.
3. Ask each member to open their own Connectors page and connect Libertino with their own Libertino account.

Adding it doesn't give anyone access to someone else's files, social pages or credits, since each person signs in separately. Credits and plans belong to each person's Libertino account too.

We suggest that Claude asks for approval each time for **Post to social pages** and **Cancel a scheduled post**, because both affect what the public sees. You can set this for each tool in the connector's settings.

If your network only allows certain addresses, these are the ones to add:

- `api.libertino.chat`
- `app.libertino.chat`
- `clerk.libertino.chat`
- `accounts.libertino.chat`

Sign-in uses OAuth, a standard way to connect two services without sharing a password. Libertino asks for the `openid`, `profile` and `offline_access` permissions, which tell us who is signed in and keep them connected.

## Your files and your privacy

Files stay in your gallery for 30 days, and then we delete them. You can delete them sooner in your studio, and it's a good idea to download anything you'd like to keep. Each file has a long, secret link so that Claude can show it to you, and anyone you share that link with can open the file.

When you ask for a transcript or automatic captions, the sound goes to an AI model through OpenRouter. DeepInfra runs our safety check on small copies of pictures and videos. Neither one gets your email address or account ID from us.

Our partner Post for Me handles the sign-in to each social network and sends your posts. It keeps the captions and files you post, while we don't store your captions ourselves. Our [privacy page](/privacy) explains all of this in more detail.

## Disconnect Libertino

Open Connectors in Claude, select Libertino and choose **Disconnect**. Your Libertino account and your files stay as they are. Scheduled posts will still go out, so cancel any you don't want first.

## We're here to help

If you're stuck, email [support@libertino.chat](mailto:support@libertino.chat) and tell us what you asked for and what you saw instead. Please leave out passwords and card numbers, as we never need them.

A nice way to begin is with one short clip. Ask Claude to trim it and add captions, and you'll soon have something ready to share. Happy editing!
