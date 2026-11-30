const PLATFORM = "X";
const DEFAULT_INSTANCE = "nitter.mie.foundation";
const NITTER_INSTANCES = [
    "nitter.mie.foundation",
    "nohup.cz",
    "nitter.ip6arpa.uk",
    "nitter.netbub.com",
    "nitter.catsarch.com",
    "nitter.tiekoetter.com",
    "nitter.kareem.one"
];

let _config = {};
let _settings = {};
let _instance = DEFAULT_INSTANCE;

// Dynamic instance priority: instances that answer move to the front, failing
// ones sink to the back, so the most "open" instance is always tried first.
var _instanceOrder = NITTER_INSTANCES.slice();
// Cookies captured from solved Anubis challenges, per instance ("k=v; k2=v2").
var _anubisCookies = {};

// =============================================================================
// URL helpers
// =============================================================================

const RE_CHANNEL = /^https?:\/\/(?:[^/]+)\/([A-Za-z0-9_]{1,15})(?:\/(?:media|with_replies|likes)?)?\/?(?:\?.*)?$/;
const RE_STATUS  = /^https?:\/\/(?:[^/]+)\/[A-Za-z0-9_]{1,15}\/status\/(\d+)/;
const RESERVED_PATHS = { "search":1, "home":1, "explore":1, "settings":1, "i":1, "intent":1, "notifications":1, "messages":1, "compose":1, "hashtag":1, "login":1, "signup":1 };
const LEGACY_INSTANCES = ["xcancel.com", "nitter.net", "nitter.poast.org", "nitter.space", "nitter.privacyredirect.com", "nitter.click", "nitterts.pages.dev", "shitter.thepixora.com", "lightbrd.com"];

function isXDomain(url) {
    try {
        var parsed = new URL(url);
        var host = parsed.hostname.toLowerCase().replace(/^www\./, "");
        if (host === "x.com" || host === "twitter.com" || host === "mobile.twitter.com" || host === "t.co") return true;
        if (NITTER_INSTANCES.indexOf(host) >= 0) return true;
        if (LEGACY_INSTANCES.indexOf(host) >= 0) return true;
        return false;
    } catch(e) {
        return false;
    }
}

source.enable = function(conf, settings, savedState) {
    _config = conf || {};
    _settings = settings || {};
    _instance = NITTER_INSTANCES[parseInt((_settings.nitterInstance) || 0)] || DEFAULT_INSTANCE;
};

source.setSettings = function(settings) {
    _settings = settings || {};
    _instance = NITTER_INSTANCES[parseInt((_settings.nitterInstance) || 0)] || DEFAULT_INSTANCE;
};

source.saveState = function() {
    return JSON.stringify({});
};

function baseUrl() {
    return "https://" + _instance;
}

function toNitterUrl(url) {
    return url.replace(/^https?:\/\/(?:x\.com|twitter\.com)/i, baseUrl());
}

function extractUsername(url) {
    var m = url.match(/^https?:\/\/[^/]+\/([A-Za-z0-9_]{1,15})(?:\/|$)/);
    return m ? m[1] : null;
}

function extractTweetId(url) {
    var m = url.match(/\/status\/(\d+)/);
    return m ? m[1] : null;
}

function parseUnixDate(str) {
    try {
        var d = new Date(str);
        return isNaN(d.getTime()) ? null : Math.floor(d.getTime() / 1000);
    } catch(e) {
        return null;
    }
}

// =============================================================================
// Page classification
// =============================================================================

function isBotChallenge(html) {
    if (!html) return false;
    var lower = html.toLowerCase();
    return lower.indexOf("anubis") >= 0 ||
           lower.indexOf("verifying your browser") >= 0 ||
           lower.indexOf("checking your browser") >= 0 ||
           lower.indexOf("making sure you're not a bot") >= 0 ||
           lower.indexOf("cf-browser-verification") >= 0 ||
           lower.indexOf("ddos-guard") >= 0 ||
           lower.indexOf("just a moment") >= 0 ||
           lower.indexOf("attention required") >= 0 ||
           lower.indexOf("proof-of-work") >= 0 ||
           lower.indexOf("challenge-platform") >= 0 ||
           lower.indexOf("_cf_chl_opt") >= 0 ||
           lower.indexOf("cf_chl_prog") >= 0 ||
           lower.indexOf("please turn javascript on") >= 0 ||
           lower.indexOf("we are checking your browser") >= 0;
}

function isHardBlock(html) {
    if (!html) return false;
    var lower = html.toLowerCase();
    return lower.indexOf("forbidden") >= 0 ||
           lower.indexOf("access denied") >= 0 ||
           lower.indexOf("service is suspended") >= 0 ||
           lower.indexOf("has been suspended") >= 0 ||
           lower.indexOf("enable javascript") >= 0 ||
           lower.indexOf("cloudflare") >= 0;
}

function looksLikeNitter(html) {
    if (!html || html.length < 500) return false;
    return html.indexOf('class="timeline-item') >= 0 ||
           html.indexOf('class="profile-card') >= 0 ||
           html.indexOf('class="tweet-stat') >= 0 ||
           html.indexOf('class="main-tweet') >= 0 ||
           html.indexOf('class="tweet-body') >= 0 ||
           html.indexOf('class="profile-stat') >= 0 ||
           html.indexOf('class="tweet-content') >= 0 ||
           html.indexOf('class="profile-bio') >= 0;
}

var HTTP_HEADERS = [
    {
        "User-Agent": "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.200 Mobile Safari/537.36",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
        "Accept-Encoding": "gzip, deflate, br",
        "Cookie": "hlsPlayback=on; theme=dark",
        "Referer": "https://www.google.com/"
    },
    {
        "User-Agent": "curl/7.68.0",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.5",
        "Cookie": "hlsPlayback=on; theme=dark"
    }
];

// =============================================================================
// Rate limiting and instance priority
// =============================================================================

var BAN_MINUTES = 10;
var _blockedInstances = {};

function markInstanceBlocked(instance) {
    _blockedInstances[instance] = Date.now() + BAN_MINUTES * 60 * 1000;
}

function isInstanceBlocked(instance) {
    var until = _blockedInstances[instance];
    if (!until) return false;
    if (Date.now() > until) {
        delete _blockedInstances[instance];
        return false;
    }
    return true;
}

function promoteInstance(instance) {
    var i = _instanceOrder.indexOf(instance);
    if (i > 0) {
        _instanceOrder.splice(i, 1);
        _instanceOrder.unshift(instance);
    }
}

function demoteInstance(instance) {
    var i = _instanceOrder.indexOf(instance);
    if (i >= 0) {
        _instanceOrder.splice(i, 1);
        _instanceOrder.push(instance);
    }
}

function instanceOrder() {
    var open = [], blocked = [];
    for (var i = 0; i < _instanceOrder.length; i++) {
        if (isInstanceBlocked(_instanceOrder[i])) blocked.push(_instanceOrder[i]);
        else open.push(_instanceOrder[i]);
    }
    if (open.length === 0) {
        // Worst case: every instance is blacklisted. Clear the blacklist and
        // retry everything rather than refusing outright.
        _blockedInstances = {};
        return _instanceOrder.slice();
    }
    return open.concat(blocked);
}

function isRateLimited(resp) {
    if (resp.code === 429) return true;
    if (!resp.body) return false;
    var lower = resp.body.toLowerCase();
    return lower.indexOf("rate limit") >= 0 ||
           lower.indexOf("temporarily banned") >= 0 ||
           lower.indexOf("too many requests") >= 0 ||
           lower.indexOf("request limit") >= 0;
}

// =============================================================================
// HTTP fetching with instance fallback
// =============================================================================

function isCaptchaException(e) {
    return e && typeof e === "object" && e.constructor && e.constructor.name === "CaptchaRequiredException";
}

// Anubis REJECT pages ("Access Denied: error code ...") are terminal bans, not
// solvable challenges. They must not be handed to the user as a captcha.
function isAnubisReject(html) {
    if (!html) return false;
    var lower = html.toLowerCase();
    return lower.indexOf("reject.webp") >= 0 ||
           (lower.indexOf("anubis") >= 0 &&
            (lower.indexOf("access denied") >= 0 || lower.indexOf("error code") >= 0));
}

// A solvable Anubis challenge (proof-of-work shell) can be solved in-plugin.
function isAnubisChallenge(html) {
    if (!html) return false;
    var lower = html.toLowerCase();
    return lower.indexOf("/.within.website/") >= 0 &&
           lower.indexOf("anubis") >= 0 &&
           !isAnubisReject(html);
}

function headersFor(base, instance) {
    var h = {};
    for (var k in base) h[k] = base[k];
    var cookies = "hlsPlayback=on; theme=dark";
    if (_anubisCookies[instance]) cookies = _anubisCookies[instance] + "; " + cookies;
    h["Cookie"] = cookies;
    return h;
}

function setCookiesFromResponse(resp) {
    var out = [];
    try {
        var hs = resp.headers;
        if (!hs) return out;
        for (var key in hs) {
            if (!key || key.toLowerCase() !== "set-cookie") continue;
            var vals = hs[key];
            if (!vals) continue;
            if (typeof vals === "string") vals = [vals];
            for (var i = 0; i < vals.length; i++) {
                var c = String(vals[i]).split(";")[0].trim();
                if (c && c.indexOf("=") > 0) out.push(c);
            }
        }
    } catch (e) {}
    return out;
}

function mergeCookies(oldStr, list) {
    var map = {};
    if (oldStr) {
        var parts = oldStr.split("; ");
        for (var i = 0; i < parts.length; i++) {
            var eq = parts[i].indexOf("=");
            if (eq > 0) map[parts[i].substring(0, eq)] = parts[i].substring(eq + 1);
        }
    }
    for (var j = 0; j < list.length; j++) {
        var eq2 = list[j].indexOf("=");
        if (eq2 > 0) map[list[j].substring(0, eq2)] = list[j].substring(eq2 + 1);
    }
    var out = [];
    for (var name in map) out.push(name + "=" + map[name]);
    return out.join("; ");
}

function sha256Hex(str) {
    try {
        if (typeof utility !== "undefined" && utility && utility.sha256String)
            return utility.sha256String(str);
    } catch (e) {}
    return jsSha256Hex(str);
}

// Pure-JS SHA-256 fallback for engines without utility.sha256String (desktop).
function jsSha256Hex(ascii) {
    function rrot(v, n) { return (v >>> n) | (v << (32 - n)); }
    var K = [
        0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
        0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
        0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
        0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
        0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
        0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
        0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
        0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
    var l = ascii.length;
    var totalWords = ((((l + 8) >> 6) << 4) + 16);
    var words = new Array(totalWords);
    for (var z = 0; z < totalWords; z++) words[z] = 0;
    for (var i = 0; i < l; i++) words[i >> 2] |= (ascii.charCodeAt(i) & 0xff) << (24 - (i % 4) * 8);
    words[l >> 2] |= 0x80 << (24 - (l % 4) * 8);
    words[totalWords - 1] = l * 8;
    var h = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
    var w = new Array(64);
    for (var b = 0; b < totalWords; b += 16) {
        for (var t = 0; t < 16; t++) w[t] = words[b + t] | 0;
        for (var t2 = 16; t2 < 64; t2++) {
            var s0 = rrot(w[t2 - 15], 7) ^ rrot(w[t2 - 15], 18) ^ (w[t2 - 15] >>> 3);
            var s1 = rrot(w[t2 - 2], 17) ^ rrot(w[t2 - 2], 19) ^ (w[t2 - 2] >>> 10);
            w[t2] = (w[t2 - 16] + s0 + w[t2 - 7] + s1) | 0;
        }
        var a = h[0], bb = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
        for (var t3 = 0; t3 < 64; t3++) {
            var S1 = rrot(e, 6) ^ rrot(e, 11) ^ rrot(e, 25);
            var ch = (e & f) ^ (~e & g);
            var t1 = (hh + S1 + ch + K[t3] + w[t3]) | 0;
            var S0 = rrot(a, 2) ^ rrot(a, 13) ^ rrot(a, 22);
            var mj = (a & bb) ^ (a & c) ^ (bb & c);
            var t2b = (S0 + mj) | 0;
            hh = g; g = f; f = e; e = (d + t1) | 0;
            d = c; c = bb; bb = a; a = (t1 + t2b) | 0;
        }
        h[0] = (h[0] + a) | 0; h[1] = (h[1] + bb) | 0; h[2] = (h[2] + c) | 0; h[3] = (h[3] + d) | 0;
        h[4] = (h[4] + e) | 0; h[5] = (h[5] + f) | 0; h[6] = (h[6] + g) | 0; h[7] = (h[7] + hh) | 0;
    }
    var hex = "";
    for (var q = 0; q < 8; q++) hex += ("00000000" + (h[q] >>> 0).toString(16)).slice(-8);
    return hex;
}

// Extract the embedded challenge object from a modern Anubis challenge page
// (<script id="anubis_challenge" type="application/json">).
function extractAnubisChallenge(html) {
    var m = html && html.match(/<script id="anubis_challenge"[^>]*>([\s\S]*?)<\/script>/);
    if (!m) return null;
    try {
        var parsed = JSON.parse(m[1].trim());
        if (parsed && parsed.challenge && parsed.rules) return parsed;
        return null;
    } catch (e) {
        return null;
    }
}

// Find a Refresh header (HTTP header or meta tag) on the challenge response.
function findRefreshUrl(resp) {
    try {
        var hs = resp.headers;
        if (hs) {
            for (var key in hs) {
                if (key && key.toLowerCase() === "refresh" && hs[key]) {
                    var v = typeof hs[key] === "string" ? hs[key] : hs[key].join(";;");
                    var m = String(v).match(/url=([^]+)$/);
                    if (m) return m[1].replace(/\r|\n/g, "").trim();
                }
            }
        }
    } catch (e) {}
    var mm = resp.body && resp.body.match(/<meta[^>]*http-equiv="refresh"[^>]*content="[^"]*url=([^"]+)"/i);
    if (mm) return mm[1];
    return null;
}

// The engine has no timers; metarefresh challenges require waiting out a short
// delay before the server accepts the pass, so spin on the clock.
function spinWait(ms) {
    var t0 = Date.now();
    while (Date.now() - t0 < ms) {}
}

// Solve an Anubis challenge without the captcha UI. Handles the modern
// embedded-challenge format (metarefresh and proofofwork algorithms) and the
// legacy make-challenge API. The auth cookie lands in the http client's cookie
// jar (and is also captured from Set-Cookie headers), so later requests pass.
function trySolveAnubis(instance, pageUrl, baseHeaders, chalResp) {
    try {
        var parsedUrl = new URL(pageUrl);
        var path = parsedUrl.pathname + (parsedUrl.search || "");
        var api = "https://" + instance + "/.within.website/x/cmd/anubis/api/";
        var passCookies = [];
        function done(resp) {
            var got = setCookiesFromResponse(resp);
            if (got.length > 0) _anubisCookies[instance] = mergeCookies(_anubisCookies[instance], got);
            passCookies = passCookies.concat(got);
            return resp.isOk || got.length > 0;
        }

        var embedded = extractAnubisChallenge(chalResp && chalResp.body);
        var passResp = null;

        // Capture the challenge page's cookies (verification cookie) up front so
        // the pass request carries them even if the engine has no cookie jar.
        var pre = setCookiesFromResponse(chalResp);
        if (pre.length > 0) _anubisCookies[instance] = mergeCookies(_anubisCookies[instance], pre);

        if (embedded && embedded.rules && embedded.rules.algorithm === "metarefresh") {
            // Follow the Refresh header/meta after the required delay.
            var refreshUrl = findRefreshUrl(chalResp);
            if (!refreshUrl) return false;
            if (refreshUrl.indexOf("https://") !== 0) refreshUrl = "https://" + instance + refreshUrl;
            spinWait(((embedded.rules.difficulty || 1) + 1) * 1000);
            passResp = http.GET(refreshUrl, headersFor(baseHeaders, instance), false);
            return done(passResp);
        }

        if (embedded && embedded.rules && embedded.rules.algorithm === "proofofwork") {
            var chal = embedded.challenge;
            if (!chal || !chal.randomData) return false;
            var difficulty = embedded.rules.difficulty || chal.difficulty || 4;
            if (difficulty > 5) return false;
            var target = new Array(difficulty + 1).join("0");
            var nonce = 0;
            var hex = "";
            var t0 = Date.now();
            for (;;) {
                hex = sha256Hex(chal.randomData + nonce);
                if (hex.substring(0, difficulty) === target) break;
                nonce++;
                if ((nonce & 8191) === 0 && Date.now() - t0 > 20000) return false;
            }
            var powUrl = api + "pass-challenge?id=" + encodeURIComponent(chal.id) +
                         "&response=" + hex + "&nonce=" + nonce +
                         "&redir=" + encodeURIComponent(path) +
                         "&elapsedTime=" + (Date.now() - t0);
            passResp = http.GET(powUrl, headersFor(baseHeaders, instance), false);
            return done(passResp);
        }

        // Legacy flow: challenge issued through the make-challenge API.
        var mk = http.GET(api + "make-challenge?redir=" + encodeURIComponent(path), headersFor(baseHeaders, instance), false);
        if (!mk.isOk || !mk.body) return false;
        var legacy = JSON.parse(mk.body);
        if (!legacy || !legacy.challenge) return false;
        var diff2 = legacy.difficulty || 4;
        if (diff2 > 5) return false;
        var target2 = new Array(diff2 + 1).join("0");
        var nonce2 = 0;
        var t2 = Date.now();
        for (;;) {
            var hex2 = sha256Hex(legacy.challenge + nonce2);
            if (hex2.substring(0, diff2) === target2) break;
            nonce2++;
            if ((nonce2 & 8191) === 0 && Date.now() - t2 > 20000) return false;
        }
        passResp = http.GET(api + "pass-challenge?id=" + encodeURIComponent(legacy.id) +
                            "&redir=" + encodeURIComponent(path) +
                            "&nonce=" + nonce2 + "&response=" + hex2 +
                            "&elapsedTime=" + (Date.now() - t2),
                            headersFor(baseHeaders, instance), false);
        return done(passResp);
    } catch (e) {
        return false;
    }
}

function httpGetWithFallback(pathOrUrl) {
    var order = instanceOrder();
    var MAX_ATTEMPTS = order.length * HTTP_HEADERS.length;
    var lastError = "";
    var captchaUrl = null;
    var captchaBody = null;
    var anyRateLimited = false;
    var attempts = 0;
    for (var j = 0; j < order.length && attempts < MAX_ATTEMPTS; j++) {
        var inst = order[j];
        for (var h = 0; h < HTTP_HEADERS.length && attempts < MAX_ATTEMPTS; h++) {
            attempts++;
            var url;
            if (pathOrUrl.indexOf("http") === 0) {
                url = pathOrUrl.replace(/^https?:\/\/[^\/]+/, "https://" + inst);
            } else {
                url = "https://" + inst + pathOrUrl;
            }
            try {
                var resp = http.GET(url, headersFor(HTTP_HEADERS[h], inst), false);
                if (isRateLimited(resp)) {
                    // Move on to the next instance instead of giving up.
                    markInstanceBlocked(inst);
                    demoteInstance(inst);
                    anyRateLimited = true;
                    lastError = "Rate limited by " + inst;
                    break;
                }
                if (resp.code === 404) {
                    return null;
                }
                var isOk = resp.isOk && resp.body;
                var reject = isOk && isAnubisReject(resp.body);
                var isChallenge = isOk && !reject && isBotChallenge(resp.body);
                var isBlocked = isOk && !reject && !isChallenge && isHardBlock(resp.body);
                if (isOk && !isChallenge && !isBlocked && looksLikeNitter(resp.body)) {
                    promoteInstance(inst);
                    _instance = inst;
                    return resp.body;
                }
                if (reject) {
                    markInstanceBlocked(inst);
                    demoteInstance(inst);
                    lastError = "Blocked by " + inst;
                    break;
                }
                if (isChallenge) {
                    if (!captchaUrl) {
                        captchaUrl = resp.url || url;
                        captchaBody = resp.body;
                    }
                    // Try to solve Anubis challenges in-plugin before bothering the user.
                    if (isAnubisChallenge(resp.body) && trySolveAnubis(inst, url, HTTP_HEADERS[h], resp)) {
                        var resp2 = http.GET(url, headersFor(HTTP_HEADERS[h], inst), false);
                        if (resp2.isOk && resp2.body && looksLikeNitter(resp2.body) &&
                            !isBotChallenge(resp2.body) && !isHardBlock(resp2.body)) {
                            promoteInstance(inst);
                            _instance = inst;
                            return resp2.body;
                        }
                    }
                    lastError = "Bot challenge on " + inst;
                    break;
                } else if (isBlocked) {
                    markInstanceBlocked(inst);
                    demoteInstance(inst);
                    lastError = "Blocked by " + inst;
                    break;
                } else {
                    lastError = "HTTP " + (resp.code || "?") + " from " + inst;
                }
            } catch(e) {
                lastError = e.message + " (" + inst + ")";
            }
        }
    }
    if (captchaBody) {
        throw new CaptchaRequiredException(captchaUrl || "https://" + NITTER_INSTANCES[0], captchaBody);
    }
    throw new ScriptException(
        anyRateLimited
            ? "All Nitter instances are rate-limiting this connection. Wait a few minutes and try again. (" + lastError + ")"
            : "All Nitter instances are blocking this endpoint (" + lastError + ")"
    );
}

// =============================================================================
// HTML and value parsing
// =============================================================================

function parseHtml(html) {
    return domParser.parseFromString(html, "text/html");
}

function resolveUrl(url) {
    if (!url) return "";
    if (url.startsWith("/pic/") || url.startsWith("/")) {
        return baseUrl() + url;
    }
    return url;
}

function parseStatNum(str) {
    if (!str) return 0;
    str = str.replace(/,/g, "").trim();
    var mult = 1;
    if (str.indexOf("M") >= 0 || str.indexOf("m") >= 0) mult = 1000000;
    else if (str.indexOf("K") >= 0 || str.indexOf("k") >= 0) mult = 1000;
    var num = parseFloat(str.replace(/[^0-9.]/g, ""));
    return isNaN(num) ? 0 : Math.round(num * mult);
}

function parseDurationText(str) {
    if (!str) return 0;
    str = str.trim();
    var parts = str.split(":");
    if (parts.length === 2) {
        var m = parseInt(parts[0], 10);
        var s = parseInt(parts[1], 10);
        if (isNaN(m) || isNaN(s)) return 0;
        return m * 60 + s;
    }
    if (parts.length === 3) {
        var h = parseInt(parts[0], 10);
        var m = parseInt(parts[1], 10);
        var s = parseInt(parts[2], 10);
        if (isNaN(h) || isNaN(m) || isNaN(s)) return 0;
        return h * 3600 + m * 60 + s;
    }
    return 0;
}

// =============================================================================
// Tweet statistics
// =============================================================================

function extractLikesFromTweet(el) {
    var likes = 0;
    try {
        var statEls = el.querySelectorAll(".tweet-stat");
        for (var i = 0; i < statEls.length; i++) {
            var container = statEls[i].querySelector(".icon-container");
            if (container) {
                var icon = container.querySelector(".icon-heart, .icon-favorite");
                if (icon) {
                    likes = parseStatNum(container.textContent.trim());
                    break;
                }
            }
        }
    } catch(e) {}
    return likes;
}

function extractViewsFromTweet(el) {
    var views = -1;
    try {
        var statEls = el.querySelectorAll(".tweet-stat");
        for (var i = 0; i < statEls.length; i++) {
            var container = statEls[i].querySelector(".icon-container");
            if (container) {
                var icon = container.querySelector(".icon-views");
                if (icon) {
                    views = parseStatNum(container.textContent.trim());
                    break;
                }
            }
        }
    } catch(e) {}
    return views;
}

// =============================================================================
// Feed and profile parsing
// =============================================================================

function extractTweetsFromDoc(doc, skipMain, onlyVideos) {
    var items = [];
    var tweetEls = doc.querySelectorAll(".timeline-item");
    for (var i = 0; i < tweetEls.length; i++) {
        var el = tweetEls[i];
        if (skipMain) {
            var parent = el.parentElement;
            while (parent) {
                if (hasClass(parent, "main-tweet")) {
                    break;
                }
                parent = parent.parentElement;
            }
            if (parent) continue;
        }
        var tweetBody = el.querySelector(".tweet-body");
        if (!tweetBody) continue;

        var textEl = el.querySelector(".tweet-content");
        var text = textEl ? textEl.textContent.trim() : "";
        if (!text) continue;

        var usernameEl = el.querySelector(".username");
        var username = usernameEl ? usernameEl.textContent.trim().replace("@", "") : "";
        if (!username) {
            username = el.getAttribute("data-username") || "unknown";
        }

        var fullnameEl = el.querySelector(".fullname");
        var fullname = fullnameEl ? fullnameEl.textContent.trim() : username;

        var avatarEl = el.querySelector(".tweet-avatar img") || el.querySelector("img.avatar");
        var avatarUrl = avatarEl ? resolveUrl(avatarEl.getAttribute("src") || "") : "";

        var dateEl = el.querySelector(".tweet-date a") || el.querySelector("time");
        var dateStr = "";
        var link = "";
        if (dateEl) {
            dateStr = dateEl.getAttribute("title") || dateEl.getAttribute("datetime") || "";
            link = dateEl.getAttribute("href") || "";
        }
        if (link && link.startsWith("/")) {
            link = baseUrl() + link;
        }

        var thumbUrl = "";
        var hasVideo = false;
        var isLive = false;

        var imgEls = el.querySelectorAll(".attachment .still-image img, .attachments img");
        if (imgEls.length > 0) {
            thumbUrl = resolveUrl(imgEls[0].getAttribute("src") || "");
        }

        var videoEl = el.querySelector("video");
        if (videoEl) {
            hasVideo = true;
            var poster = videoEl.getAttribute("poster");
            if (poster && !thumbUrl) thumbUrl = resolveUrl(poster);
            var dataUrl = videoEl.getAttribute("data-url") || "";
            if (dataUrl && dataUrl.indexOf("/broadcasts/") >= 0 && dataUrl.indexOf("/stream") >= 0) {
                isLive = true;
            }
        }

        var cardEl = el.querySelector(".card");
        if (cardEl && !hasVideo) {
            var cardVideo = cardEl.querySelector("video");
            if (cardVideo) {
                hasVideo = true;
                var cardPoster = cardVideo.getAttribute("poster");
                if (cardPoster && !thumbUrl) thumbUrl = resolveUrl(cardPoster);
            }
        }

        if (onlyVideos && !hasVideo) continue;

        var tweetId = extractTweetId(link) || link;
        var views = extractViewsFromTweet(el);
        var authorLink = new PlatformAuthorLink(
            new PlatformID(PLATFORM, username, _config.id || ""),
            fullname || username,
            baseUrl() + "/" + username,
            avatarUrl || ""
        );

        try {
            var dt = parseUnixDate(dateStr);
            if (hasVideo) {
                var item = {
                    id:         new PlatformID(PLATFORM, tweetId, _config.id || ""),
                    name:       text.substring(0, 100) || "Tweet",
                    thumbnails: new Thumbnails(thumbUrl ? [new Thumbnail(thumbUrl, 0, 0, 0)] : []),
                    author:     authorLink,
                    duration:   isLive ? -1 : 0,
                    viewCount:  views > 0 ? views : 0,
                    url:        link,
                    isLive:     isLive || false,
                    shareUrl:   link
                };
                if (dt) item.datetime = dt;
                items.push(new PlatformVideo(item));
            } else {
                var imgs = [];
                for (var k = 0; k < imgEls.length; k++) {
                    var s = imgEls[k].getAttribute("src");
                    if (s) imgs.push(resolveUrl(s));
                }
                var postItem = {
                    id:          new PlatformID(PLATFORM, tweetId, _config.id || ""),
                    name:        text.substring(0, 100) || "Tweet",
                    author:      authorLink,
                    url:         link,
                    images:      imgs,
                    thumbnails:  imgs.map(function(img) { return new Thumbnails([new Thumbnail(img, 0, 0, 0)]); }),
                    description: text
                };
                if (dt) postItem.datetime = dt;
                items.push(new PlatformPost(postItem));
            }
        } catch(e) {}
    }
    return items;
}

function extractProfileMetaFromDoc(doc) {
    var nameEl = doc.querySelector(".profile-card-fullname");
    var name = nameEl ? nameEl.textContent.trim() : "";
    var avatarEl = doc.querySelector(".profile-card-avatar img");
    var avatarUrl = avatarEl ? resolveUrl(avatarEl.getAttribute("src") || "") : "";
    var descEl = doc.querySelector(".profile-bio");
    var description = descEl ? descEl.textContent.trim() : "";

    var subscribers = 0;
    var statEls = doc.querySelectorAll(".profile-statlist li");
    for (var i = 0; i < statEls.length; i++) {
        var header = statEls[i].querySelector(".profile-stat-header");
        if (header && header.textContent.toLowerCase().indexOf("follower") >= 0) {
            var numEl = statEls[i].querySelector(".profile-stat-num");
            if (numEl) subscribers = parseStatNum(numEl.textContent.trim());
        }
    }

    var bannerEl = doc.querySelector(".profile-banner img, .banner img");
    var banner = bannerEl ? resolveUrl(bannerEl.getAttribute("src") || "") : "";

    return {
        name: name,
        avatarUrl: avatarUrl,
        description: description,
        subscribers: subscribers,
        banner: banner
    };
}

// =============================================================================
// Comments
// =============================================================================

function hasClass(el, cls) {
    if (!el) return false;
    var attr = el.getAttribute("class");
    if (!attr) return false;
    return (" " + attr + " ").indexOf(" " + cls + " ") >= 0;
}

function scrapeRepliesFromDoc(doc, contextUrl) {
    var comments = [];
    var tweetEls = doc.querySelectorAll(".timeline-item");
    for (var i = 0; i < tweetEls.length; i++) {
        var el = tweetEls[i];
        var parent = el.parentElement;
        while (parent) {
            if (hasClass(parent, "main-tweet") || hasClass(parent, "main-thread") || hasClass(parent, "before-tweet")) {
                break;
            }
            parent = parent.parentElement;
        }
        if (parent) continue;

        var textEl = el.querySelector(".tweet-content");
        var text = textEl ? textEl.textContent.trim() : "";
        if (!text) continue;

        var nameEl = el.querySelector(".fullname");
        var handleEl = el.querySelector(".username");
        var avEl = el.querySelector(".tweet-avatar img") || el.querySelector("img.avatar");
        var dateEl = el.querySelector(".tweet-date a") || el.querySelector("time");
        var handle = handleEl ? handleEl.textContent.trim().replace("@", "") : "unknown";
        var name = nameEl ? nameEl.textContent.trim() : handle;
        var avatar = avEl ? resolveUrl(avEl.getAttribute("src") || "") : "";
        var ts = dateEl ? parseUnixDate(dateEl.getAttribute("title") || dateEl.getAttribute("datetime")) : 0;

        var tweetLink = el.querySelector(".tweet-link");
        var dateLink = el.querySelector(".tweet-date a");
        var replyHref = tweetLink ? tweetLink.getAttribute("href") : (dateLink ? dateLink.getAttribute("href") : null);
        var replyTweetUrl = null;
        if (replyHref) {
            replyHref = replyHref.replace(/#m$/, "");
            replyTweetUrl = replyHref.startsWith("/") ? baseUrl() + replyHref : replyHref;
        }

        var likes = extractLikesFromTweet(el);
        var commentId = replyHref ? extractTweetId(replyHref) : (handle + "_" + i);
        comments.push(new PlatformComment({
            id:         new PlatformID(PLATFORM, commentId || (handle + "_" + i), _config.id || ""),
            contextUrl: contextUrl,
            author:     new PlatformAuthorLink(
                            new PlatformID(PLATFORM, handle, _config.id || ""),
                            name,
                            baseUrl() + "/" + handle,
                            avatar || ""
                        ),
            message:    text,
            rating:     new RatingLikes(likes),
            likes:      likes,
            date:       ts || 0,
            // Unknown without fetching each reply's own page. Claiming a
            // nonzero count makes the app show a Replies button that opens an
            // empty page ("expected at least one reply" toast).
            replyCount: 0,
            context:    replyTweetUrl ? { tweetUrl: replyTweetUrl } : {}
        }));
    }
    return comments;
}

// =============================================================================
// Content details (videos, posts, live)
// =============================================================================

function scrapeMainTweet(doc, html, url) {
    var mainTweet = doc.querySelector(".main-tweet .timeline-item") || doc.querySelector(".timeline-item");
    var s = {
        text: "", username: "unknown", fullname: "unknown", avatarUrl: "",
        dateStr: "", thumbUrl: "", imgs: [], videoSources: [], isLive: false,
        duration: 0, likes: 0, views: 0
    };
    if (!mainTweet) return s;

    var textEl = mainTweet.querySelector(".tweet-content");
    s.text = textEl ? textEl.textContent.trim() : "";

    var usernameEl = mainTweet.querySelector(".username");
    s.username = usernameEl ? usernameEl.textContent.trim().replace("@", "") : extractUsername(url) || "unknown";

    var fullnameEl = mainTweet.querySelector(".fullname");
    s.fullname = fullnameEl ? fullnameEl.textContent.trim() : s.username;

    var avatarEl = mainTweet.querySelector(".tweet-avatar img") || mainTweet.querySelector("img.avatar");
    s.avatarUrl = avatarEl ? resolveUrl(avatarEl.getAttribute("src") || "") : "";

    var dateEl = mainTweet.querySelector(".tweet-date a") || mainTweet.querySelector("time");
    s.dateStr = dateEl ? (dateEl.getAttribute("title") || dateEl.getAttribute("datetime") || "") : "";

    var durationEl = mainTweet.querySelector(".overlay-duration");
    s.duration = durationEl ? parseDurationText(durationEl.textContent) : 0;

    var imgEls = mainTweet.querySelectorAll(".attachment .still-image img, .attachments img");
    for (var n = 0; n < imgEls.length; n++) {
        var sAttr = imgEls[n].getAttribute("src");
        if (sAttr) s.imgs.push(resolveUrl(sAttr));
    }
    if (s.imgs.length > 0) s.thumbUrl = s.imgs[0];

    var videoEl = mainTweet.querySelector("video");
    if (videoEl) {
        var poster = videoEl.getAttribute("poster");
        if (poster && !s.thumbUrl) s.thumbUrl = resolveUrl(poster);
        var dataUrl = videoEl.getAttribute("data-url") || "";
        if (dataUrl && dataUrl.indexOf("/broadcasts/") >= 0 && dataUrl.indexOf("/stream") >= 0) {
            s.isLive = true;
            s.videoSources.push({url: resolveUrl(dataUrl), type: "application/x-mpegURL"});
        }
        var sources = videoEl.querySelectorAll("source");
        for (var i = 0; i < sources.length; i++) {
            var src = sources[i].getAttribute("src") || sources[i].src || "";
            var type = sources[i].getAttribute("type") || "";
            if (src) s.videoSources.push({url: resolveUrl(src), type: type});
        }
        if (s.videoSources.length === 0) {
            var dataVideoUrl = videoEl.getAttribute("data-url") || "";
            if (dataVideoUrl && dataVideoUrl.indexOf("/stream") < 0 && dataVideoUrl.indexOf(".m3u8") >= 0) {
                s.videoSources.push({url: resolveUrl(dataVideoUrl), type: "application/x-mpegURL"});
            } else if (dataVideoUrl && (dataVideoUrl.indexOf(".mp4") >= 0 || dataVideoUrl.indexOf("/video/") >= 0)) {
                s.videoSources.push({url: resolveUrl(dataVideoUrl), type: "video/mp4"});
            }
            var videoLink = mainTweet.querySelector("a.video-link, a[href*='video.twimg']");
            if (videoLink) {
                var vhref = videoLink.getAttribute("href") || "";
                if (vhref && vhref.indexOf("video.twimg") >= 0) s.videoSources.push({url: resolveUrl(vhref), type: "video/mp4"});
            }
        }
    }
    if (s.videoSources.length === 0) {
        var mp4Match = html.match(/https?:\/\/video\.twimg\.com\/[^"'\s]+\.mp4/);
        if (mp4Match) s.videoSources.push({url: mp4Match[0], type: "video/mp4"});
        var m3u8Match = html.match(/https?:\/\/video\.twimg\.com\/[^"'\s]+\.m3u8/);
        if (m3u8Match) s.videoSources.push({url: m3u8Match[0], type: "application/x-mpegURL"});
    }

    if (!s.isLive && s.text.toLowerCase().indexOf("live") >= 0) {
        var liveBadge = mainTweet.querySelector(".live-badge, .live-indicator, [data-live]");
        if (liveBadge) s.isLive = true;
    }

    s.likes = extractLikesFromTweet(mainTweet);
    s.views = extractViewsFromTweet(mainTweet);
    return s;
}

const IS_DESKTOP = bridge.buildPlatform === "desktop";
const ARTICLES_ENABLED = false;

function constructPostDetails(s, url, originalUrl) {
    var dt = parseUnixDate(s.dateStr) || Math.floor(Date.now() / 1000);
    var base = {
        id:       new PlatformID(PLATFORM, extractTweetId(url) || url, _config.id || ""),
        name:     s.text.substring(0, 100) || "Tweet",
        author:   new PlatformAuthorLink(
                      new PlatformID(PLATFORM, s.username, _config.id || ""),
                      s.fullname || s.username,
                      baseUrl() + "/" + s.username,
                      s.avatarUrl || ""
                  ),
        datetime: dt,
        url:      originalUrl || url || "",
        rating:   new RatingLikes(s.likes)
    };
    var text = s.text || "";

    if (ARTICLES_ENABLED) {
        var segments = [];
        if (s.imgs.length > 0) segments.push(new ArticleImagesSegment(s.imgs, ""));
        if (text) segments.push(new ArticleTextSegment(text, 1));
        return new PlatformArticleDetails({
            id:         base.id,
            name:       base.name,
            author:     base.author,
            datetime:   dt,
            url:        base.url,
            rating:     base.rating,
            summary:    text.substring(0, 300) || "Tweet",
            thumbnails: new Thumbnails(s.imgs.length > 0 ? [new Thumbnail(s.imgs[0], 0)] : []),
            segments:   segments
        });
    }

    return new PlatformPostDetails({
        id:          base.id,
        name:        base.name,
        author:      base.author,
        datetime:    dt,
        url:         base.url,
        rating:      base.rating,
        description: text,
        images:      s.imgs,
        thumbnails:  s.imgs.map(function(img) { return new Thumbnails([new Thumbnail(img, 0)]); }),
        textType:    Type.Text.Raw,
        content:     text
    });
}

function buildVideoDetails(url, originalUrl) {
    var html = _detailHtmlCache[url] || httpGetWithFallback(url);
    if (!html) throw new ScriptException("Tweet not found: " + originalUrl);
    var doc = parseHtml(html);
    var s = scrapeMainTweet(doc, html, url);

    if (!s.thumbUrl) {
        var ogImg = doc.querySelector('meta[property="og:image"]');
        if (ogImg) s.thumbUrl = ogImg.getAttribute("content") || "";
    }

    var tweetId = extractTweetId(url) || url;
    var datetime = parseUnixDate(s.dateStr) || Math.floor(Date.now() / 1000);

    var sources = [];
    var liveSource = null;
    for (var j = 0; j < s.videoSources.length; j++) {
        var vs = s.videoSources[j];
        if (!vs.url) continue;
        if (vs.type === "application/x-mpegURL" || vs.url.indexOf(".m3u8") >= 0) {
            var hls = new HLSSource({name: "HLS", url: vs.url, priority: true});
            sources.push(hls);
            if (s.isLive) liveSource = hls;
        } else {
            sources.push(new VideoUrlSource({name: "Video", url: vs.url, container: "video/mp4", codec: "h264", width: 0, height: 0, bitrate: 0, duration: s.isLive ? -1 : (s.duration || 0)}));
        }
    }

    if (sources.length === 0) return constructPostDetails(s, url, originalUrl);

    return new PlatformVideoDetails({
        id:         new PlatformID(PLATFORM, tweetId, _config.id || ""),
        name:       s.text.substring(0, 100) || "Tweet",
        thumbnails: new Thumbnails(s.thumbUrl ? [new Thumbnail(s.thumbUrl, 0)] : []),
        author:     new PlatformAuthorLink(
                        new PlatformID(PLATFORM, s.username, _config.id || ""),
                        s.fullname || s.username,
                        baseUrl() + "/" + s.username,
                        s.avatarUrl || ""
                    ),
        url:        originalUrl || url || "",
        shareUrl:   originalUrl || url || "",
        datetime:   datetime,
        viewCount:  s.views > 0 ? s.views : 0,
        duration:   s.isLive ? -1 : (s.duration || 0),
        description: s.text || "",
        isLive:     s.isLive || false,
        video:      new VideoSourceDescriptor(sources),
        subtitles:  [],
        rating:     new RatingLikes(s.likes)
    });
}

function buildPostDetails(url, originalUrl) {
    var html = httpGetWithFallback(url);
    if (!html) throw new ScriptException("Post not found: " + originalUrl);
    var doc = parseHtml(html);
    var s = scrapeMainTweet(doc, html, url);
    return constructPostDetails(s, url, originalUrl);
}

// =============================================================================
// Source methods
// =============================================================================

source.getContentRecommendations = function(url) {
    return new VideoPager([], false, {});
};

source.getHome = function() {
    return new ContentPager([], false, {});
};

source.getSearchCapabilities = function() {
    return {
        types: [Type.Feed.Mixed],
        sorts: [Type.Order.Chronological],
        filters: []
    };
};

source.searchSuggestions = function(query) { return []; };

source.search = function(query, type, order, filters, continuationToken) {
    var videosOnly = _settings.searchVideosOnly === true || _settings.searchVideosOnly === "true";
    var url = "/search?f=tweets&q=" + encodeURIComponent(query);
    var html = httpGetWithFallback(url);
    var doc = parseHtml(html);
    return new VideoPager(extractTweetsFromDoc(doc, false, videosOnly), false, {});
};

source.searchChannels = function(query, continuationToken) {
    var results = [];
    var html = null;
    try {
        html = httpGetWithFallback("/search?f=user&q=" + encodeURIComponent(query));
    } catch(e) {
        if (isCaptchaException(e)) throw e;
    }
    if (html) {
        var doc = parseHtml(html);
        var cards = doc.querySelectorAll(".timeline-item");
        for (var i = 0; i < cards.length; i++) {
            var card = cards[i];
            var nameEl = card.querySelector(".fullname");
            var handleEl = card.querySelector(".username");
            var avEl = card.querySelector(".tweet-avatar img, img.avatar");
            var bioEl = card.querySelector(".bio, .profile-bio, .tweet-content");
            var handle = handleEl ? handleEl.textContent.trim().replace("@", "") : null;
            if (!handle) continue;
            var name = nameEl ? nameEl.textContent.trim() : handle;
            var avatar = avEl ? resolveUrl(avEl.getAttribute("src") || "") : "";
            var bio = bioEl ? bioEl.textContent.trim() : "";
            results.push(new PlatformChannel({
                id:          new PlatformID(PLATFORM, handle, _config.id || ""),
                name:        name,
                thumbnail:   avatar,
                banner:      "",
                subscribers: 0,
                description: bio,
                url:         baseUrl() + "/" + handle,
                links:       {}
            }));
        }
    }
    if (results.length === 0) {
        var trimmed = (query || "").trim().replace(/^@/, "");
        if (/^[A-Za-z0-9_]{1,15}$/.test(trimmed)) {
            var pHtml = httpGetWithFallback("/" + trimmed);
            if (pHtml) {
                var pMeta = extractProfileMetaFromDoc(parseHtml(pHtml));
                if (pMeta.name) {
                    results.push(new PlatformChannel({
                        id:          new PlatformID(PLATFORM, trimmed, _config.id || ""),
                        name:        pMeta.name,
                        thumbnail:   pMeta.avatarUrl || "",
                        banner:      pMeta.banner || "",
                        subscribers: pMeta.subscribers || 0,
                        description: pMeta.description || "",
                        url:         baseUrl() + "/" + trimmed,
                        links:       {}
                    }));
                }
            }
        }
    }
    return new ChannelPager(results, false, {});
};

source.getSearchChannelContentsCapabilities = function() {
    return source.getSearchCapabilities();
};

source.searchChannelContents = function(url, query, type, order, filters, continuationToken) {
    return source.getChannelContents(url, type, order, filters, continuationToken);
};

source.isChannelUrl = function(url) {
    if (!isXDomain(url)) return false;
    if (RE_STATUS.test(url)) return false;
    var m = url.match(RE_CHANNEL);
    if (!m) return false;
    return !RESERVED_PATHS[m[1].toLowerCase()];
};

source.getChannel = function(url) {
    var username = extractUsername(url);
    if (!username) throw new ScriptException("Cannot extract username from: " + url);
    var html = httpGetWithFallback("/" + username);
    if (!html) throw new ScriptException("User not found: " + username);
    var doc = parseHtml(html);
    var meta = extractProfileMetaFromDoc(doc);
    return new PlatformChannel({
        id:          new PlatformID(PLATFORM, username, _config.id || ""),
        name:        meta.name || username,
        thumbnail:   meta.avatarUrl || "",
        banner:      meta.banner || "",
        subscribers: meta.subscribers || 0,
        description: meta.description || "",
        url:         baseUrl() + "/" + username,
        links:       {}
    });
};

source.getChannelContents = function(url, type, order, filters, continuationToken) {
    var username = extractUsername(url);
    if (!username) throw new ScriptException("Cannot extract username from: " + url);
    var results = [];
    var mediaOnly = _settings.mediaOnly !== false && _settings.mediaOnly !== "false";
    var gotResults = false;
    if (mediaOnly) {
        var html = httpGetWithFallback("/" + username + "/media");
        if (html) {
            var doc = parseHtml(html);
            results = extractTweetsFromDoc(doc, false, false);
            gotResults = results.length > 0;
        }
    }
    if (!gotResults) {
        var html = httpGetWithFallback("/" + username);
        if (html) {
            var doc = parseHtml(html);
            results = extractTweetsFromDoc(doc, false, false);
        }
    }
    if (type === Type.Feed.Videos) {
        results = results.filter(function(c) { return c && c.duration !== undefined; });
    } else if (type === Type.Feed.Posts || type === "POSTS") {
        results = results.filter(function(c) { return c && c.images !== undefined; });
    }
    return new ContentPager(results, false, {});
};

source.getChannelPosts = function(url) {
    var username = extractUsername(url);
    if (!username) throw new ScriptException("Cannot extract username from: " + url);
    var html = httpGetWithFallback("/" + username);
    if (!html) return new ContentPager([], false, {});
    var doc = parseHtml(html);
    var all = extractTweetsFromDoc(doc, false, false);
    var posts = all.filter(function(c) { return c && c.images !== undefined; });
    return new ContentPager(posts, false, {});
};

source.getShorts = function() {
    return new ContentPager([], false, {});
};

var _detailHtmlCache = {};

function fetchDetailHtml(url) {
    var nUrl = toNitterUrl(url);
    if (_detailHtmlCache[nUrl]) return _detailHtmlCache[nUrl];
    var html = httpGetWithFallback(nUrl);
    if (html) _detailHtmlCache[nUrl] = html;
    return html;
}

function tweetHasVideo(url) {
    var html = null;
    try {
        html = fetchDetailHtml(url);
    } catch(e) {
        return true;
    }
    if (!html) return true;
    try {
        var doc = parseHtml(html);
        var mainTweet = doc.querySelector(".main-tweet .timeline-item") || doc.querySelector(".timeline-item");
        if (mainTweet && mainTweet.querySelector("video")) return true;
        var scoped = mainTweet ? mainTweet.querySelector("a.video-link, a[href*='video.twimg']") : null;
        if (scoped) return true;
        var mainDiv = doc.querySelector(".main-tweet");
        if (mainDiv && mainDiv.querySelector("video")) return true;
        return false;
    } catch(e) {
        return true;
    }
}

source.isContentDetailsUrl = function(url) {
    return isXDomain(url) && RE_STATUS.test(url);
};

source.getContentDetails = function(url) {
    return buildVideoDetails(toNitterUrl(url), url);
};

source.isPostUrl = function(url) {
    if (!isXDomain(url) || !RE_STATUS.test(url)) return false;
    return !tweetHasVideo(url);
};

source.isVideoDetailsUrl = function(url) {
    if (!isXDomain(url) || !RE_STATUS.test(url)) return false;
    return tweetHasVideo(url);
};

source.getPostDetails = function(url) {
    return buildPostDetails(toNitterUrl(url), url);
};

source.getChannelVideos = function(url, type, order, filters, continuationToken) {
    return source.getChannelContents(url, type, order, filters, continuationToken);
};

source.getPost = function(url) {
    return buildPostDetails(toNitterUrl(url), url);
};

source.getComments = function(url, continuationToken) {
    var n = RE_STATUS.exec(url);
    if (!n) return new CommentPager([], false, {});
    var nUrl = toNitterUrl(url);
    var html = httpGetWithFallback(nUrl);
    if (!html) return new CommentPager([], false, {});
    var doc = parseHtml(html);
    return new CommentPager(scrapeRepliesFromDoc(doc, url), false, {});
};

source.getSubComments = function(comment) {
    if (!comment || typeof comment !== "object") {
        return new CommentPager([], false, {});
    }
    if (!comment.context || !comment.context.tweetUrl) {
        return new CommentPager([], false, {});
    }
    var tweetUrl = comment.context.tweetUrl;
    var html = httpGetWithFallback(tweetUrl);
    if (!html) return new CommentPager([], false, {});
    var doc = parseHtml(html);
    return new CommentPager(scrapeRepliesFromDoc(doc, tweetUrl), false, {});
};
