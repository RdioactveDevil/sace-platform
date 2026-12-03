# gradefarm. reels (9:16)

Four 19–20 second vertical videos for TikTok, Instagram Reels, YouTube Shorts and
Facebook. They're built from on-brand recreations of real app screens, and every
feature shown exists in the app. Text appears word by word like auto-captions, so
they work muted, which is how most people watch.

| File | For | Hook |
|---|---|---|
| `out/01-comes-back.mp4` | Students, Year 11–12 | "POV: you got this wrong in Week 2" |
| `out/02-explain-your-way.mp4` | Students, Year 11–12 | "Chem makes zero sense? Make AI explain it with footy." |
| `out/03-parents-167-hours.mp4` | Parents | "Their tutor sees them 1 hour a week. What about the other 167?" |
| `out/04-ranked.mp4` | Students, Year 10–12 | "Studying, but make it ranked." |

Words stay inside the safe zone (y 220–1520 px, clear of the right-hand buttons),
so TikTok's and Instagram's buttons don't cover them.

## Before you post

1. **Add sound in the app.** The files have a silent audio track. In TikTok or
   CapCut, add a trending sound at low volume, or the voiceover below. Trending
   sounds reach more people organically. For **paid ads**, use the platform's
   commercial music library (TikTok Commercial Music Library, Meta Sound
   Collection). Licensed chart music isn't allowed in ads.
2. **Voiceover (optional).** Paste the lines into ElevenLabs with an Australian
   voice (search the voice library for "Australian"), export one MP3 per reel
   and drop it on the timeline in CapCut. Each line starts at the time shown.
3. **Use the tracked link** for each reel (below) in your bio link or as the
   ad's destination. Sign-ups then record which reel and campaign brought them.

## 01 · It comes back

Voiceover:
| 0:00 | You got this wrong in week two. |
| 0:03 | You see the working straight away. |
| 0:06 | Most apps move on. This one brings it back. An hour later. Four days later. Three weeks later. |
| 0:12 | Every question in your course is a square. Make the whole field gold. |
| 0:16 | gradefarm. Start one subject free. |

Caption: `the app that won't let you forget what you got wrong 😭 SACE + VCE #sace #vce #year12 #studytok #chemistry #adelaide #studywithme`

Link: `https://www.gradefarm.com.au/?utm_source=tiktok&utm_medium=organic&utm_campaign=dec-launch&utm_content=01-comes-back`

## 02 · Explain it your way

Voiceover:
| 0:00 | Chem makes zero sense? Make AI explain it with footy. |
| 0:03 | Plain: straight to the formula. |
| 0:06 | Or with footy. |
| 0:10 | Or gaming. |
| 0:13 | Or literally anything. Baking. Netball. Minecraft. |
| 0:17 | Titan. The AI tutor inside gradefarm. |

Caption: `moles explained with footy actually makes sense?? 🏉 #sace #vce #chemistry #year11 #year12 #studytok #aitutor`

Link: `https://www.gradefarm.com.au/?utm_source=tiktok&utm_medium=organic&utm_campaign=dec-launch&utm_content=02-explain-your-way`

Ideas for more: the same format with Maths Methods, Physics or Biology, and with
analogies students suggest in the comments ("explain it with Taylor Swift" works
in the app, but don't name a celebrity in a **paid** ad).

## 03 · The other 167 hours (parents)

Voiceover:
| 0:00 | Their tutor sees them one hour a week. |
| 0:03 | What about the other one hundred and sixty-seven? |
| 0:06 | You get their week, every Sunday: what they practised, what improved, what's next. |
| 0:12 | And for under-fifteens, the AI tutor stays off until a parent says yes. |
| 0:17 | gradefarm. Start one subject free. |

Caption (Facebook / Instagram): `A tutor helps for an hour. gradefarm. keeps them practising the other 167, and emails you their week every Sunday. Built for SACE and VCE. Start one subject free.`

Link: `https://www.gradefarm.com.au/?utm_source=facebook&utm_medium=paid&utm_campaign=parents-dec&utm_content=03-parents`
For Year 6 parents, send the same video to `https://www.gradefarm.com.au/year-6?utm_source=facebook&utm_medium=paid&utm_campaign=y6-selective&utm_content=03-parents`

The email in the video is labelled "Example email". Keep that label: the numbers are
illustrative, not a real student's results.

## 04 · Ranked

Voiceover:
| 0:00 | Studying, but make it ranked. |
| 0:03 | Right answers earn XP. Wrong ones cost it, so there's no farming easy points. |
| 0:07 | Gold. |
| 0:10 | Weekly leagues. Top five move up. |
| 0:13 | Then post your rank. Your link's on it, and a mate who joins gets you both a free week. |
| 0:17 | gradefarm. |

Caption: `studying but it's ranked 🏆 who's hitting Gold before term 1? #sace #vce #year12 #studytok #gamified #studymotivation`

Link: `https://www.gradefarm.com.au/?utm_source=instagram&utm_medium=organic&utm_campaign=dec-launch&utm_content=04-ranked`

## Paid ads: a starting setup

- **Students (TikTok, Instagram Reels):** reels 01, 02 and 04. Target Australia
  (South Australia and Victoria first), ages 16–18; under-18 targeting allows
  only age and location. Optimise for **Complete Registration** once the pixel
  is live. Run all three for 3–4 days and keep the one with the cheapest sign-up.
- **Parents (Facebook, Instagram):** reel 03. Target South Australia and Victoria,
  ages 35–55, interests in education. Optimise for **Complete Registration**, or
  **Lead** for the Year 6 readiness check.
- Start at $20–30 a day per campaign. Wait for about 50 conversions before
  judging a campaign or changing its targeting.
- Post the same reels organically too. Boost any organic post that does well
  (TikTok Spark Ads / Instagram "Boost") instead of making a new ad.

## Turning on the pixels and the referral programme

1. Apply the migration `supabase/migrations/20261203000000_referrals.sql`
   (Actions → Apply database migrations).
2. Make a Meta pixel (Meta Events Manager → Connect data → Web) and a TikTok
   pixel (TikTok Ads Manager → Tools → Events → Web events → Manual setup).
3. In Vercel → Project → Settings → Environment Variables (Production), add
   `VITE_META_PIXEL_ID` and `VITE_TIKTOK_PIXEL_ID`, then redeploy. They're read at
   build time.
4. Check it: open the site in a private window with Meta Pixel Helper or TikTok
   Pixel Helper installed. You should see a PageView on the home page and none
   once signed in.

Which campaigns bring sign-ups (Supabase SQL editor):

```sql
select utm ->> 'utm_source' as source, utm ->> 'utm_campaign' as campaign,
       utm ->> 'utm_content' as reel, count(*) as signups, count(referrer_id) as referred
from account_acquisition group by 1, 2, 3 order by 4 desc;
```

## Editing and re-rendering

Each reel is one HTML file. Every frame is a function of time in `render(t)`,
with shared helpers in `engine.js` and shared styles in `reel.css`. Change any
words in the HTML, then from this folder (needs Playwright's Chromium and
ffmpeg, about 30 seconds a reel):

```
node render.cjs all                                  # every reel into out/
node render.cjs 02-explain-your-way.html out/02.mp4  # one reel
```

To make a new reel, copy the closest one, keep its timings, change the scenes,
and number it `05-….html`.
