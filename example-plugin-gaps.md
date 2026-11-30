
### 24. `source.saveState()` Must Return a String — `null` Crashes the Android App

When `source.saveState` is defined, the app clones plugin clients through `saveState()`, which reads the result with `executeTyped<V8ValueString>`. Returning `null` from JS makes Javet throw `V8ValueNull cannot be cast to V8ValueString` on the phone. Desktop (ClearScript) tolerates `null`, so the bug never shows up there, and it affects videos and posts alike.

```javascript
source.saveState = function () {
  return null;                       // crashes Android: V8ValueNull -> V8ValueString
};
source.saveState = function () {
  return JSON.stringify({});         // correct: always a string
};
```

The custom Example already returns `JSON.stringify(...)`. Any plugin that returns `null` here (the X plugin did until v16) should be checked.

### 25. Android `PlatformArticleDetails` Cannot Be Serialized in the Current Build

`JSArticleDetails` declares its own `contentType` while its base `JSContent` already has one. Gson (used by the DevPortal and by any Android-side serialization) rejects the class with `declares multiple JSON fields named 'contentType'`. `JSPost`/`JSPostDetails` avoid this because they override `contentType` with a getter that has no backing field. Plugins that emit `PlatformArticleDetails` (e.g. the Patreon plugin's Android branch) hit this same class; treat article details as unreliable on this build and prefer `PlatformPostDetails`.

### 26. Captcha `cookiesToFind` Is an Intersection — List At Most One Cookie

`WebViewRequirementExtractor` finishes the captcha activity only when **every** cookie name in `cookiesToFind` is found (`.all { ... }`). Listing `["cf_clearance", "__cf_bm", "anubis-auth", ...]` can never be satisfied, because no instance sets all of them at once: the webview solves the challenge, lands on the real page, and the activity never exits and never saves cookies. List exactly one cookie name — or none, which finishes on the first request (useless). Related: Anubis instance cookies carry a random suffix (`anubis-auth-347ddb4a`, `techaro.lol-anubis-auth-...`), so hardcoded Anubis cookie names cannot match anything. Keep `cf_clearance` for Cloudflare-fronted instances and solve Anubis in-plugin (item 27).

### 27. Anubis Challenges Can Be Solved In-Plugin (No Captcha UI Needed)

Modern Anubis (v1.28.x) embeds the challenge in the page: `<script id="anubis_challenge" type="application/json">{rules:{algorithm, difficulty}, challenge:{id, randomData, ...}}</script>`. The `make-challenge` API 404s on these versions. Two solvable algorithms:

- `metarefresh`: the challenge response carries an HTTP `Refresh: N; url=/.within.website/x/cmd/anubis/api/pass-challenge?challenge=<randomData>&id=<id>&redir=<path>` header (or an equivalent meta tag). Wait `difficulty + 1` seconds (the server rejects early passes: `issuedAt + difficulty*800ms`), then GET that URL with the challenge's verification cookie. No hashing.
- `proofofwork`: compute `sha256(randomData + nonce)` for `nonce = 0,1,2,...` until the hex digest has `difficulty` leading zeros, then GET `pass-challenge?id=<id>&response=<hex>&nonce=<nonce>&redir=<path>&elapsedTime=<ms>` (`elapsedTime` is required and float-parsed). Verified against Anubis source: `web/js/worker/sha256.ts`, `lib/challenge/proofofwork/proofofwork.go`.

The pass response sets the auth cookie (`<prefix>-anubis-auth-<suffix>`) on a 302; the engine's cookie jar applies it to later requests. The plugin also captures `Set-Cookie` headers explicitly (`resp.headers` is exposed to JS) so it works even without a jar. Anubis REJECT pages ("Access Denied: error code ...", `reject.webp`) are terminal bans, not challenges — treat them as hard blocks and move to the next instance. `utility.sha256String` exists on Android (`PackageUtilities`) but not in the desktop CLI engine, so keep a pure-JS SHA-256 fallback (a difficulty-4 PoW takes ~100 ms in JS).

### 28. Comment Fields the Binder Actually Reads: `rating` (Not `likes`) and `date` in Seconds

`PlatformComment`'s shim reads `obj.rating` (a `RatingLikes`) — a `likes` number in the constructor object is dropped and every comment shows 0 likes. `date` is read by `JSComment` as epoch **seconds** (`LocalDateTime.ofEpochSecond(it.toLong(), 0, UTC)`); passing milliseconds produces dates tens of thousands of years in the future. Match the Example plugin: `rating: new RatingLikes(n)`, `date: unixSeconds`.

### 29. Nitter Date Titles Break `new Date()` — Normalize the Middle Dot

Nitter renders dates as `<a title="Nov 29, 2026 · 7:15 PM UTC">6h</a>` (no `<time datetime>` child on current deployments). The middle dot makes `new Date(...)` return `Invalid Date`, so every tweet silently lost its real date (details fell back to "now", feed items had no `datetime` at all). Normalize: replace `·` with a space, then parse; and prefer a `time[datetime]` ISO attribute when a deployment has one.

### 30. `Type.Feed` Has No `Posts` Member — Filter Mixed Pagers by `plugin_type`

`Type.Feed` is `{Videos, Streams, Mixed, Live, Subscriptions, Shorts}`. A plugin filter written as `type === Type.Feed.Posts` compares against `undefined` and never fires (a `|| "POSTS"` string check is what actually runs). Field-sniffing mixed content (`c.images !== undefined`) is also wrong: the `PlatformPost` shim sets `images ?? []` unconditionally, so posts and videos are distinguishable reliably only by `plugin_type` ("PlatformPost" vs "PlatformVideo").

### 31. t.co Links Must Not Be Claimed by Channel/Content Matchers

`t.co` short links encode neither a channel nor a status; claiming them routes `getChannel("t.co/abc")` to a bogus profile fetch. Keep allowlists exact-host and only claim hosts the plugin can actually resolve.
