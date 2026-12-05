# Ring developer API: scroll back through recordings

Home Assistant gives Mantel live Ring video and the newest recording only. Ring's own developer API (the [Ring Partner API](https://developer.amazon.com/docs/ring/api-documentation.html)) gives the rest: footage from any moment Ring kept, so you can scroll back through a 24/7 camera's day or jump between motion and doorbell events, plus Ring's own live video. Mantel fetches a minute of footage when you look at it and keeps nothing.

You set this up once, as a **private app**: Ring's way for one household to use its API (up to 10 Ring accounts, never listed in the Ring app store).

## What you need

- A Ring plan that records (Ring Protect / Ring Home). The timeline can only show what Ring kept: the 24/7 cameras' full days, and the event clips for the others.
- Cameras **without** Ring's end-to-end encryption. Ring's API cannot return video from end-to-end encrypted cameras.
- Mantel reachable from the internet over **https**. Ring's servers call Mantel to finish linking and to send motion and doorbell events. A [Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/) to Mantel's port is the simplest way. Set Mantel's `PUBLIC_URL` to that address (for example `https://mantel.example.com`) and restart it. If you put Cloudflare Access in front, leave `/api/ring/*` open: those paths check Ring's signature themselves.
- Mantel's server must call Ring from your home connection. Ring's firewall refuses many cloud and VPN addresses with a 406.

## Steps

1. Register at the [Ring developer console](https://developer.amazon.com/ring/console/apps). Ring asks for a one-time identity check with a photo ID; the name on your profile must match it.
2. Open **Private Apps**, then **Create New App**. Name it Mantel and give it the device and video scopes it offers.
3. Save the **Client ID**, **Client Secret** and **HMAC Signature Key** somewhere safe. Ring shows them only once; losing them means deleting the app and making a new one.
4. In Mantel, open **Settings, Ring (developer API)**. It shows four addresses built from `PUBLIC_URL`. In Ring's console, under **Account linking**, paste them:
   - Account Link URL: `https://…/api/ring/link`
   - Token Exchange URL: `https://…/api/ring/token-exchange`
   - Webhook URL: `https://…/api/ring/webhook`
   - App Homepage URL: `https://…/settings#integrations`
     Save, then run **Test, Validate account linking** in Ring's console.
5. Back in Mantel, paste the Client ID, Client secret and HMAC signature key, save, and press **Test**.
6. On your phone, in the Ring app, open **My Ring Apps**, choose Mantel, pick the cameras and confirm. Ring opens Mantel's link page: type Mantel's **admin PIN**. The page says "Ring is linked".

## On the wall

- **Home, cameras card:** "Scroll back through recordings" opens the timeline.
- **Live view and doorbell pop-up:** "Scroll back" opens the timeline just before that moment.
- **Timeline:** pick the camera and the day, then drag the strip. The centre line is the moment shown; stills follow your finger, and the footage plays when you let go, one minute after another. Dots are motion; larger orange dots are doorbell presses. **Earlier** and **Later** jump between them. **Live** plays Ring's live video in the same place.

## Live view: Home Assistant or Ring

**Live view uses** chooses where the pop-up's live video comes from:

- **Home Assistant** (default): sound, and sessions as long as you keep watching.
- **Ring's API**: video only, and Ring ends each session after 60 seconds (30 for battery cameras).

Try both on your wall and keep whichever starts faster.

## Not yet checked against a real account

Ring's documentation gives exact shapes for linking, tokens, clips and live video, and Mantel follows them. For the device list and the event history it only says "JSON:API", so Mantel reads the usual places and logs the first answer's shape (`ring: first devices answer` and `ring: first history answer` in Mantel's log). If cameras show the wrong name or the timeline has no dots, send that log line and the parser can be fixed in minutes. Motion and doorbell events from the webhook fill the timeline either way, from the day you link.
