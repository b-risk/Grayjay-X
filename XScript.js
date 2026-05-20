// Platform information
const PLATFORM = "X (Twitter)";
const DEFAULT_INSTANCE = "nitter.net";

const NITTER_INSTANCES = [
    "nitter.net",
    "nitter.catsarch.com",
    "nitter.tiekoetter.com",
    "nuku.trabun.org",
    "xcancel.com",
    "lightbrd.com",
    "nitter.space",
    "nitter.poast.org",
    "nitter.privacyredirect.com",
    "nitter.kareem.one"
];

let config = {};
let settings = {};
let instance = DEFAULT_INSTANCE;

source.enable = function (conf, _settings) {
    config = conf;
    settings = _settings;
    const idx = parseInt(settings.nitterInstance) || 0;
    instance = NITTER_INSTANCES[idx] || DEFAULT_INSTANCE;
};

source.getHome = function () {
    var resp = httpGetNitter("/search?q=" + encodeURIComponent('NASA') + "&f=users");
    throw new ScriptException(resp.body)
    if (!resp.isOk) 
        return new ChannelPager([], false);
    var feed = (settings.homeFeedSource || "0") === "0" ? "top" : "live";
    return new XSearchPager("/search?f=" + feed);
};

source.searchSuggestions = function () {
    return [];
};

source.getSearchCapabilities = function () {
    return { types: [Type.Feed.Mixed], sorts: [Type.Order.Chronological], filters: [] };
};

source.search = function (query, type, order, filters, continuationToken) {
    return new XSearchPager("/search?q=" + encodeURIComponent(query) + "&f=top");
};

source.getSearchChannelContentsCapabilities = function () {
    return { types: [Type.Feed.Mixed], sorts: [Type.Order.Chronological], filters: [] };
};

source.searchChannelContents = function (url, query, type, order, filters, continuationToken) {
    return source.getChannelContents(url, type, order, filters, continuationToken);
};

source.searchChannels = function (query) {
    var resp = httpGetNitter("/search?q=" + encodeURIComponent(query) + "&f=users");
    if (!resp.isOk) 
        return new ChannelPager([], false);

    var doc = domParser.parseFromString(resp.body, "text/html");
    var results = [];
    var cards = doc.querySelectorAll(".timeline-item, .user-item, article, .profile-card, [class*=user], [class*=profile]");

    for (var i = 0; i < cards.length; i++) {
        var c = cards[i];
        if (!c.querySelector("a[href]")) continue;
        var links = c.querySelectorAll("a[href]");
        var handle = null;
        for (var j = 0; j < links.length; j++) {
            var href = links[j].getAttribute("href");
            if (href && href.indexOf("/") >= 0 && href.indexOf("/status/") < 0 && href.indexOf("search") < 0) {
                var parts = href.replace(/\/$/, "").split("/").filter(Boolean);
                if (parts.length === 1 && parts[0].indexOf("@") >= 0) {
                    handle = parts[0].replace("@", "");
                    break;
                }
                if (parts.length === 1 && parts[0].length > 0) {
                    handle = parts[0];
                    break;
                }
            }
        }
        if (!handle) {
            var handleEl = c.querySelector(".username, .profile-username, [class*=username], a[href*='/']:not([href*='status']):not([href*='search'])");
            if (handleEl) {
                var href = handleEl.getAttribute("href") || handleEl.textContent;
                handle = href.replace(/^\//, "").replace("@", "").trim();
            }
        }
        if (!handle || handle === "search" || handle.indexOf("#") >= 0) continue;
        var nameEl = c.querySelector(".fullname, .profile-fullname, [class*=fullname]");
        var name = nameEl ? nameEl.textContent.trim() : handle;
        var bioEl = c.querySelector(".bio, .profile-bio, [class*=bio], p, .tweet-content");
        var bio = bioEl ? bioEl.textContent.trim() : "";
        var avEl = c.querySelector("img[src*=profile_images], img[src*=_400x400], img[src*=_200x200], img[src*=avatar]");
        var avatar = avEl ? avEl.getAttribute("src") : null;

        results.push(new PlatformChannel({
            id: pid(handle),
            name: name,
            thumbnail: avatar || "",
            banner: null,
            subscribers: null,
            description: bio,
            url: urlFor("/" + handle),
            links: {}
        }));
    }

    return new ChannelPager(results, false);
};

source.isChannelUrl = function (url) {
    var n = normUrl(url);
    return n !== null && n.type === "channel";
};

source.getChannel = function (url) {
    var n = normUrl(url);
    var handle = n ? n.handle : extractHandle(url);
    if (!handle) throw new ScriptException("Invalid channel URL");

    var name = handle, avatar = null, banner = null, bio = "", followers = null;

    // Try HTML page for full channel details
    try {
        var resp = httpGetNitter("/" + handle);
        if (resp.body) {
            var doc = domParser.parseFromString(resp.body, "text/html");
            var nameEl = doc.querySelector(".profile-card-fullname, .fullname, .profile-fullname, h2, [class*=fullname]");
            var avEl = doc.querySelector(".profile-card-avatar img, .avatar img, img[src*=_400x400], img[src*=_200x200], img[src*=avatar]");
            if (nameEl) name = nameEl.textContent.trim();
            if (avEl) avatar = avEl.getAttribute("src");
            var bnEl = doc.querySelector(".profile-banner img, [class*=banner] img, img[src*=_1500x500]");
            if (bnEl) banner = bnEl.getAttribute("src");
            var bioEl = doc.querySelector(".profile-card-bio, .bio, .profile-bio, [class*=bio]");
            if (bioEl) bio = bioEl.textContent.trim();
            var statEls = doc.querySelectorAll(".profile-stat-num, .stat-num, [class*=stat-num]");
            for (var i = 0; i < statEls.length; i++) {
                var txt = statEls[i].textContent.replace(/[^0-9kKmMbB.]/g, "");
                if (!txt) continue;
                try {
                    var nextSib = statEls[i].nextSibling;
                    while (nextSib && nextSib.nodeType !== 1) nextSib = nextSib.nextSibling;
                    if (nextSib) {
                        var label = nextSib.textContent.toLowerCase();
                        if (label.indexOf("follow") < 0 && label.indexOf("follower") < 0) continue;
                    }
                } catch (e) { continue; }
                var mult = txt.indexOf("M") >= 0 ? 1000000 : txt.indexOf("K") >= 0 ? 1000 : 1;
                var num = parseFloat(txt.replace(/[^0-9.]/g, ""));
                if (!isNaN(num)) followers = Math.round(num * mult);
            }
        }
    } catch (e) {}

    // RSS fallback for name and avatar
    if (!avatar || !name || name === handle) {
        try {
            var r = httpGetNitter("/" + handle + "/rss");
            if (r.body) {
                var ch = parseRSSChannel(r.body);
                if (ch.imageUrl) avatar = ch.imageUrl;
                if (ch.title && ch.title.indexOf("/") >= 0) name = ch.title.split(" / ")[0];
                else if (ch.title && ch.title.indexOf("@") >= 0) name = ch.title;
            }
        } catch (e) {}
    }

    return new PlatformChannel({
        id: pid(handle),
        name: name,
        thumbnail: avatar || "",
        banner: banner || "",
        subscribers: followers,
        description: bio,
        url: urlFor("/" + handle),
        links: {}
    });
};

source.getChannelContents = function (url, type, order, filters, continuationToken) {
    var n = normUrl(url);
    var handle = n ? n.handle : extractHandle(url);
    if (!handle) throw new ScriptException("Invalid channel URL");
    return new XFeedPager(handle);
};

source.isContentDetailsUrl = function (url) {
    var n = normUrl(url);
    if (!n) return false;
    if (n.type === "broadcast") return true;
    if (n.type === "tweet") {
        var tryPages = [
            "/" + n.handle + "/status/" + n.id + "?embed",
            "/" + n.handle + "/status/" + n.id
        ];
        for (var pi = 0; pi < tryPages.length; pi++) {
            try {
                var resp = httpGetNitter(tryPages[pi]);
                if (resp.body) {
                    var b = resp.body;
                    if (b.indexOf("/i/broadcasts/") >= 0 || b.indexOf("amplify_video_thumb") >= 0 || b.indexOf("tweet_video_thumb") >= 0 || b.indexOf("<video") >= 0)
                        return true;
                }
            } catch (e) {}
        }
        // RSS fallback when HTML returns empty body
        try {
            var rr = httpGetNitter("/" + n.handle + "/rss");
            if (rr.body) {
                var items = parseRSSItems(rr.body);
                for (var ii = 0; ii < items.length; ii++) {
                    if (items[ii].guid === n.id) {
                        if (items[ii].title.indexOf("/i/broadcasts/") >= 0)
                            return true;
                        if (extractVideoSrc(items[ii].description))
                            return true;
                    }
                }
            }
        } catch (e) {}
        return false;
    }
    return false;
};

source.isPostUrl = function (url) {
    var n = normUrl(url);
    return n !== null && n.type === "tweet";
};

source.getPost = function (url) {
    var n = normUrl(url);
    if (!n || n.type !== "tweet") throw new ScriptException("Invalid tweet URL");
    var result = getPostDetails(n.handle, n.id);
    if (result) return result;
    throw new ScriptException("Could not load post details");
};

source.getContentDetails = function (url) {
    var n = normUrl(url);
    if (!n || (n.type !== "tweet" && n.type !== "broadcast")) throw new ScriptException("Invalid URL");

    // Broadcast URLs - try enabling HLS on nitter first, then get stream URL
    if (n.type === "broadcast") {
        var nitterUrl = urlFor("/i/broadcasts/" + n.id);
        var streamUrl = null, thumb = null;
        var dbg = "";
        try {
            var resp1 = httpGetNitter("/i/broadcasts/" + n.id);
            dbg += "fetch1 isOk=" + resp1.isOk + " bodyLen=" + (resp1.body ? resp1.body.length : 0) + "; ";
            if (resp1.body && resp1.body.indexOf("enablehls") >= 0) {
                try { httpPostNitter("/enablehls", "referer=/" + n.id, {}); } catch (e) { dbg += "postErr=" + e.message + "; "; }
                var resp2 = httpGetNitter("/i/broadcasts/" + n.id);
                dbg += "fetch2 isOk=" + resp2.isOk + " bodyLen=" + (resp2.body ? resp2.body.length : 0) + "; ";
                if (resp2.body) resp1 = resp2;
            }
            if (resp1.body) {
                var m = resp1.body.match(/<video[^>]+data-url="([^"]+stream[^"]*)"/i);
                if (m && m[1]) streamUrl = m[1];
                var thumbMatch = resp1.body.match(/<video[^>]+poster="([^"]+)"/i);
                if (thumbMatch && thumbMatch[1]) thumb = thumbMatch[1];
            }
        } catch (e) { dbg += "err=" + e.message + "; "; }
        dbg += "streamUrl=" + (streamUrl ? streamUrl : "null");
        if (!streamUrl) throw new ScriptException("DEBUG: " + dbg);
        if (streamUrl) {
            if (streamUrl.indexOf("//") === 0) streamUrl = "https:" + streamUrl;
            else if (streamUrl.indexOf("/") === 0) streamUrl = baseUrl() + streamUrl;
            if (thumb) {
                if (thumb.indexOf("//") === 0) thumb = "https:" + thumb;
                else if (thumb.indexOf("/") === 0) thumb = baseUrl() + thumb;
                thumb = decodeURIComponent(thumb);
            }
            return new PlatformVideoDetails({
                id: pid(n.id),
                name: "Broadcast",
                thumbnails: thumb ? new Thumbnails([new Thumbnail(thumb, 0)]) : new Thumbnails([]),
                author: new PlatformAuthorLink(pid(), "", ""),
                url: nitterUrl,
                uploadDate: 0,
                duration: null,
                description: "X Broadcast",
                isLive: true,
                video: new VideoSourceDescriptor([new HLSSource({ name: "HLS", url: streamUrl, duration: null })]),
                rating: null
            });
        }
        var brUrl = "https://x.com/i/broadcasts/" + n.id;
        return new PlatformVideoDetails({
            id: pid(n.id),
            name: "Broadcast",
            thumbnails: new Thumbnails([]),
            author: new PlatformAuthorLink(pid(), "", ""),
            url: brUrl,
            uploadDate: 0,
            duration: null,
            description: "X Broadcast",
            isLive: true,
            video: new VideoSourceDescriptor([new HLSSource({ name: "HLS", url: brUrl, duration: null })]),
            rating: null
        });
    }

    var handle = n.handle;
    var id = n.id;
    var tweetUrl = urlFor("/" + handle + "/status/" + id);

    // Try HTML pages (non-embed first, then embed)
    var pages = ["/" + handle + "/status/" + id, "/" + handle + "/status/" + id + "?embed"];
    for (var pi = 0; pi < pages.length; pi++) {
        try {
            var resp = httpGetNitter(pages[pi]);
            if (resp.isOk) {
                var doc = domParser.parseFromString(resp.body, "text/html");
                var content = parseTweetPage(doc, handle, id, tweetUrl);
                if (content && content.video) return content;
            }
        } catch (e) {}
    }

    // RSS fallback for video/broadcast
    var r;
    try { r = httpGetNitter("/" + handle + "/rss"); } catch (e) { r = null; }
    if (r && r.isOk && r.body) {
        var items = parseRSSItems(r.body);
        for (var i = 0; i < items.length; i++) {
            var guid = items[i].guid.replace(/[^0-9]/g, "");
            if (guid === id.toString() || items[i].link.indexOf("/status/" + id) >= 0) {
                var ch = parseRSSChannel(r.body);
                var avatar = ch.imageUrl || null;
                var title = ch.title || "";
                var chName = title.split(" / ")[0] || title || handle;
                var brMatch = items[i].title.match(/\/i\/broadcasts\/(\w+)/i);
                if (brMatch && items[i].title) {
                    var broadcastId = brMatch[1];
                    var bText = cleanText(items[i].title);
                    // Use stream URL if found, otherwise fallback to x.com broadcast page
                    var hlsUrl = streamUrl ? streamUrl : "https://x.com/i/broadcasts/" + broadcastId;
                    if (streamUrl) {
                        if (streamUrl.indexOf("//") === 0) hlsUrl = "https:" + streamUrl;
                        else if (streamUrl.indexOf("/") === 0) hlsUrl = baseUrl() + streamUrl;
                    }
                    var finalThumb = streamThumb || avatar;
                    if (streamThumb) {
                        if (streamThumb.indexOf("//") === 0) streamThumb = "https:" + streamThumb;
                        else if (streamThumb.indexOf("/") === 0) streamThumb = baseUrl() + streamThumb;
                        streamThumb = decodeURIComponent(streamThumb);
                        finalThumb = streamThumb;
                    }
                    return new PlatformVideoDetails({
                        id: pid(id),
                        name: bText.substring(0, 100) || "Broadcast",
                        thumbnails: new Thumbnails([new Thumbnail(finalThumb, 0)]),
                        author: makeAuthor(handle, chName, avatar),
                        url: tweetUrl,
                        uploadDate: parseDate(items[i].pubDate),
                        duration: null,
                        description: bText,
                        isLive: true,
                        video: new VideoSourceDescriptor([new HLSSource({ name: "HLS", url: hlsUrl, duration: null })]),
                        rating: null
                    });
                }
                var src = extractVideoSrc(items[i].description);
                if (src) {
                    var vs;
                    if (src.indexOf(".m3u8") >= 0) {
                        vs = new VideoSourceDescriptor([new HLSSource({ name: "HLS", url: src, duration: null })]);
                    } else {
                        vs = new VideoSourceDescriptor([new VideoUrlSource({ container: "video/mp4", name: "Video", url: src })]);
                    }
                    return new PlatformVideoDetails({
                        id: pid(id),
                        name: cleanText(items[i].title).substring(0, 100) || "Video",
                        thumbnails: new Thumbnails([new Thumbnail(pickThumb(items[i].description) || avatar, 0)]),
                        author: makeAuthor(handle, chName, avatar),
                        url: tweetUrl,
                        uploadDate: parseDate(items[i].pubDate),
                        duration: null,
                        description: cleanText(items[i].title),
                        isLive: false,
                        video: vs,
                        rating: null
                    });
                }
            }
        }
    }

    throw new ScriptException("Could not find video in tweet");
};

source.getComments = function (url, continuationToken) {
    var n = normUrl(url);
    if (!n || n.type !== "tweet") return new CommentPager([], false);

    var resp = httpGetNitter("/" + n.handle + "/status/" + n.id);
    if (!resp.isOk) return new CommentPager([], false);

    var doc = domParser.parseFromString(resp.body, "text/html");
    var replyEls = doc.querySelectorAll(".timeline-item");
    var comments = [];
    var skipMain = true;

    for (var i = 0; i < replyEls.length; i++) {
        try {
            var el = replyEls[i];
            if (skipMain) {
                if (el.classList.contains("main-tweet")) continue;
                skipMain = false;
            }

            var textEl = el.querySelector(".tweet-content, [class*=tweet-content]");
            var text = textEl ? textEl.textContent.trim() : "";
            if (!text) continue;

            var nameEl = el.querySelector(".fullname, [class*=fullname]");
            var handleEl = el.querySelector(".username, [class*=username]");
            var avEl = el.querySelector("img[src*=profile_images], img[src*=_400x400], img[src*=_200x200]");
            var dateEl = el.querySelector("time, [datetime]");
            var likeEl = el.querySelector(".stat-likes, [class*=stat-likes]");

            var handle = handleEl ? handleEl.textContent.trim().replace("@", "") : "unknown";
            var name = nameEl ? nameEl.textContent.trim() : handle;
            var avatar = avEl ? avEl.getAttribute("src") : "";
            var ts = dateEl ? parseDate(dateEl.getAttribute("datetime")) : null;
            var likes = 0;
            if (likeEl) {
                var lt = likeEl.textContent.replace(/[^0-9kKmMbB.]/g, "");
                if (lt) {
                    var lmult = lt.indexOf("M") >= 0 ? 1000000 : lt.indexOf("K") >= 0 ? 1000 : 1;
                    var lnum = parseFloat(lt.replace(/[^0-9.]/g, ""));
                    if (!isNaN(lnum)) likes = Math.round(lnum * lmult);
                }
            }

            comments.push(new Comment({
                contextUrl: url,
                author: new PlatformAuthorLink(pid(handle), name, urlFor("/" + handle), avatar),
                message: text,
                rating: new RatingLikes(likes),
                date: ts || 0,
                replyCount: 0,
                context: { id: "reply_" + i }
            }));
        } catch (e) {}
    }

    return new CommentPager(comments, false);
};

source.getSubComments = function (comment) {
    return new CommentPager([], false);
};

function httpGetNitter(path, headers) {
    headers = headers || {};
    if (!headers["User-Agent"]) 
        headers["User-Agent"] = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36";
    
    if (!headers["Cookie"]) 
        headers["Cookie"] = "hlsPlayback=on";
    
    var url = urlFor(path);
    var resp = http.GET(url, headers);
    if (!resp.isOk) {
        var preview = resp.body ? resp.body.substring(0, 200) : "(no body)";
        throw new ScriptException("HTTP request failed: " + preview);
    }
    return resp;
}

function httpPostNitter(path, body, headers) {
    headers = headers || {};
    if (!headers["User-Agent"]) headers["User-Agent"] = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36";
    if (!headers["Content-Type"]) headers["Content-Type"] = "application/x-www-form-urlencoded";
    var url = urlFor(path);
    var resp = http.POST(url, body, headers);
    if (!resp.isOk) {
        var preview = resp.body ? resp.body.substring(0, 200) : "(no body)";
        throw new ScriptException("HTTP POST failed: " + preview);
    }
    return resp;
}

function baseUrl() {
    return "https://" + instance;
}

function urlFor(path) {
    return baseUrl() + path;
}

function extractTag(xml, tag) {
    var r = new RegExp("<" + tag + "[^>]*>([^<]*)<\\/" + tag + ">");
    var m = xml.match(r);
    return m ? m[1].trim() : "";
}

function extractCDATA(xml, tag) {
    var r = new RegExp("<" + tag + ">\\s*<!\\[CDATA\\[([\\s\\S]*?)\\]\\]><\\/" + tag + ">");
    var m = xml.match(r);
    return m ? m[1].trim() : "";
}

function parseRSSItems(xml) {
    var items = [];
    var itemRe = /<item>([\s\S]*?)<\/item>/g;
    var m;
    while ((m = itemRe.exec(xml)) !== null) {
        var x = m[1];
        items.push({
            title: extractTag(x, "title"),
            creator: extractTag(x, "dc:creator"),
            link: extractTag(x, "link"),
            guid: extractTag(x, "guid"),
            pubDate: extractTag(x, "pubDate"),
            description: extractCDATA(x, "description")
        });
    }
    return items;
}

function parseRSSChannel(xml) {
    var cm = xml.match(/<channel>([\s\S]*?)<\/channel>/);
    if (!cm) return {};
    var x = cm[1];
    var im = x.match(/<image>([\s\S]*?)<\/image>/);
    return {
        title: extractTag(x, "title"),
        link: extractTag(x, "link"),
        imageUrl: im ? extractTag(im[1], "url") : ""
    };
}

function parseDate(s) {
    if (!s) return null;
    var d = new Date(s);
    return isNaN(d.getTime()) ? null : Math.round(d.getTime() / 1000);
}

function hasVideo(desc, title) {
    return /amplify_video_thumb|tweet_video_thumb/i.test(desc)
        || /<video[\s>]/i.test(desc)
        || (title && /\/i\/broadcasts\//i.test(title));
}

function extractVideoSrc(desc) {
    var m = desc.match(/<source\s+src="([^"]+)"\s+type="video\/mp4"/i);
    if (!m) return null;
    var src = m[1];
    // Convert nitter-proxied URL to direct video.twimg.com URL
    var pp = src.indexOf("/pic/");
    if (pp >= 0) {
        var encoded = src.substring(pp + 5);
        var decoded = encoded.replace(/%2F/g, "/").replace(/%3A/g, ":").replace(/%3F/g, "?").replace(/%3D/g, "=").replace(/%26/g, "&");
        if (decoded.indexOf("https://") === 0) src = decoded;
        else if (decoded.indexOf("http://") === 0) src = decoded;
        else if (decoded.indexOf("//") === 0) src = "https:" + decoded;
        else src = "https://" + decoded;
    }
    return src;
}

function extractImages(desc) {
    var results = [];
    var re = /<img[^>]+src="([^"]+)"[^>]*>/g;
    var m;
    while ((m = re.exec(desc)) !== null) {
        if (m[1].indexOf("/pic/media/") >= 0
            && m[1].indexOf("amplify_video_thumb") < 0
            && m[1].indexOf("tweet_video_thumb") < 0)
            results.push(m[1]);
    }
    return results;
}

function pickThumb(desc) {
    var m = desc.match(/<img[^>]+src="([^"]+(?:amplify_video_thumb|tweet_video_thumb|card_img)[^"]*)"[^>]*>/);
    return m ? m[1] : null;
}

function cleanText(t) {
    return t.replace(/^RT\s+(by\s+)?@\S+:\s*/, "").trim();
}

function pid(value) {
    return new PlatformID(PLATFORM, value, config.id);
}

function makeAuthor(handle, name, avatar) {
    return new PlatformAuthorLink(pid(handle), name || "@" + handle, urlFor("/" + handle), avatar || "");
}

function getPostDetails(handle, id) {
    var tweetUrl = urlFor("/" + handle + "/status/" + id);
    // Try HTML pages (non-embed first, then embed) — post type only
    var pages = ["/" + handle + "/status/" + id, "/" + handle + "/status/" + id + "?embed"];
    for (var pi = 0; pi < pages.length; pi++) {
        try {
            var resp = httpGetNitter(pages[pi]);
            if (resp.isOk) {
                var doc = domParser.parseFromString(resp.body, "text/html");
                var content = parseTweetPage(doc, handle, id, tweetUrl);
                if (content && !content.video) return content;
            }
        } catch (e) {}
    }
    // RSS fallback for post
    var r;
    try { r = httpGetNitter("/" + handle + "/rss"); } catch (e) { r = null; }
    if (r && r.isOk && r.body) {
        var items = parseRSSItems(r.body);
        for (var i = 0; i < items.length; i++) {
            var guid = items[i].guid.replace(/[^0-9]/g, "");
            if (guid === id.toString() || items[i].link.indexOf("/status/" + id) >= 0) {
                var ch = parseRSSChannel(r.body);
                var avatar = ch.imageUrl || null;
                var title = ch.title || "";
                var chName = title.split(" / ")[0] || title || handle;
                var desc = items[i].description;
                var plain = desc ? desc.replace(/<[^>]+>/g, "") : "";
                var mediaImages = [];
                var imgR = /<img[^>]+src="([^"]+)"[^>]*>/g;
                var imgM;
                while ((imgM = imgR.exec(desc)) !== null) {
                    if (imgM[1].indexOf("/media/") >= 0 && imgM[1].indexOf("amplify_video_thumb") < 0 && imgM[1].indexOf("tweet_video_thumb") < 0)
                        mediaImages.push(imgM[1]);
                }
                var postText = cleanText(items[i].title);
                return new PlatformPostDetails({
                    id: pid(id),
                    name: postText.substring(0, 80) || "Post",
                    author: makeAuthor(handle, chName, avatar),
                    datetime: parseDate(items[i].pubDate),
                    url: tweetUrl,
                    rating: null,
                    description: plain.substring(0, 300),
                    textType: Type.Text.Markdown,
                    content: postText,
                    images: mediaImages,
                    thumbnails: mediaImages.length > 0 ? [new Thumbnail(mediaImages[0], 0)] : []
                });
            }
        }
    }
    return null;
}

function extractHandle(url) {
    try {
        var u = new URL(url);
        var parts = u.pathname.replace(/\/$/, "").split("/").filter(Boolean);
        if (parts.length > 0) return parts[0].replace("@", "");
    } catch (e) {}
    return null;
}

function extractId(url) {
    try {
        var u = new URL(url);
        var parts = u.pathname.replace(/\/$/, "").split("/").filter(Boolean);
        for (var i = 0; i < parts.length - 1; i++) {
            if (parts[i] === "status" && parts[i + 1]) return parts[i + 1];
        }
    } catch (e) {}
    return null;
}

function isNitterHost(host) {
    for (var i = 0; i < NITTER_INSTANCES.length; i++) {
        if (host === NITTER_INSTANCES[i] || host.endsWith("." + NITTER_INSTANCES[i]))
            return true;
    }
    return false;
}

function normUrl(url) {
    try {
        var u = new URL(url);
        var p = u.pathname.replace(/\/$/, "");
        var h = u.hostname;
        if (h !== "x.com" && h !== "twitter.com" && !isNitterHost(h)) return null;

        var parts = p.split("/").filter(Boolean);
        if (parts.length >= 3 && parts[parts.length - 2] === "status") {
            var handle = parts[parts.length - 3].replace("@", "");
            var id = parts[parts.length - 1];
            return { type: "tweet", handle: handle, id: id, url: urlFor("/" + handle + "/status/" + id) };
        }
        if (parts.length >= 3 && parts[0] === "i" && parts[1] === "broadcasts") {
            return { type: "broadcast", id: parts[2], url: urlFor("/i/broadcasts/" + parts[2]) };
        }
        if (parts.length >= 1) {
            return { type: "channel", handle: parts[0].replace("@", ""), url: urlFor("/" + parts[0].replace("@", "")) };
        }
    } catch (e) {}
    return null;
}

function rssItemToContent(item, handle, chName, chAvatar) {
    var id = item.guid.replace(/[^0-9]/g, "");
    var tweetUrl = urlFor("/" + handle + "/status/" + id);
    var ts = parseDate(item.pubDate);
    var desc = item.description;
    var video = hasVideo(desc, item.title);
    var imgs = extractImages(desc);
    var text = cleanText(item.title);
    var author = makeAuthor(handle, chName || handle, chAvatar);

    if (video) {
        var src = extractVideoSrc(desc);
        if (src) {
            var vs;
            if (src.indexOf(".m3u8") >= 0) {
                vs = new VideoSourceDescriptor([new HLSSource({ name: "HLS", url: src, duration: null })]);
            } else {
                vs = new VideoSourceDescriptor([new VideoUrlSource({ container: "video/mp4", name: "Video", url: src })]);
            }
            var thumb = pickThumb(desc) || (imgs.length > 0 ? imgs[0] : null);
            return new PlatformVideoDetails({
                id: pid(id),
                name: text.substring(0, 100) || "Video",
                thumbnails: new Thumbnails([new Thumbnail(thumb, 0)]),
                author: author,
                url: tweetUrl,
                uploadDate: ts,
                duration: null,
                description: text,
                isLive: false,
                video: vs,
                rating: null
            });
        }
        var thumb = pickThumb(desc) || (imgs.length > 0 ? imgs[0] : null);
        return new PlatformVideo({
            id: pid(id),
            name: text.substring(0, 100) || "Video",
            thumbnails: new Thumbnails([new Thumbnail(thumb, 0)]),
            author: author,
            datetime: ts,
            duration: null,
            viewCount: null,
            url: tweetUrl,
            shareUrl: tweetUrl,
            isLive: /\/i\/broadcasts\//i.test(item.title)
        });
    }

    var plain = desc.replace(/<[^>]+>/g, "");
    return new PlatformPostDetails({
        id: pid(id),
        name: text.substring(0, 80) || "Post",
        author: author,
        datetime: ts,
        url: tweetUrl,
        rating: null,
        description: plain.substring(0, 300),
        textType: Type.Text.Markdown,
        content: text,
        images: imgs,
        thumbnails: imgs.length > 0 ? [new Thumbnail(imgs[0], 0)] : []
    });
}

function parseTweetPage(doc, handle, id, tweetUrl) {
    var textEl = doc.querySelector(".main-tweet .tweet-content, .tweet-content, [class*=tweet-content]");
    var text = textEl ? textEl.textContent.trim() : "";
    var dateEl = doc.querySelector(".main-tweet time, .tweet-date time, [datetime]");
    var ts = dateEl ? parseDate(dateEl.getAttribute("datetime")) : null;
    var nameEl = doc.querySelector(".main-tweet .fullname, .fullname, [class*=fullname]");
    var name = nameEl ? nameEl.textContent.trim() : handle;
    var avEl = doc.querySelector(".main-tweet img[src*=_400x400], .main-tweet img[src*=_200x200], img[src*=profile_images]");
    var avatar = avEl ? avEl.getAttribute("src") : null;
    var videoEl = doc.querySelector("video source, .video-container source");
    var videoLink = doc.querySelector("a.video-container, a[href*=video.twimg], a[href*=broadcasts]");
    var broadcastMatch = text.match(/\/i\/broadcasts\/(\w+)/i);
    if (!broadcastMatch && doc.title) {
        broadcastMatch = doc.title.match(/\/i\/broadcasts\/(\w+)/i);
    }
    if (!broadcastMatch) {
        var bcLinks = doc.querySelectorAll("a[href*='/i/broadcasts/']");
        for (var bi = 0; bi < bcLinks.length; bi++) {
            var bm = bcLinks[bi].getAttribute("href").match(/\/i\/broadcasts\/(\w+)/i);
            if (bm) { broadcastMatch = bm; break; }
        }
    }
    if (!broadcastMatch && doc.body) {
        broadcastMatch = doc.body.textContent.match(/\/i\/broadcasts\/(\w+)/i);
    }
    var imgEls = doc.querySelectorAll(".attachment.image img, .attachment img:not([src*=amplify])");
    var imgs = [];
    for (var i = 0; i < imgEls.length; i++) {
        var s = imgEls[i].getAttribute("src");
        if (s && s.indexOf("/media/") >= 0) imgs.push(s);
    }
    var likeEl = doc.querySelector(".main-tweet .stat-likes, .tweet-stats .stat-likes, [class*=stat-likes]");
    var likeCount = null;
    if (likeEl) {
        var txt = likeEl.textContent.replace(/[^0-9kKmMbB.]/g, "");
        if (txt) {
            var mult = txt.indexOf("M") >= 0 ? 1000000 : txt.indexOf("K") >= 0 ? 1000 : 1;
            var num = parseFloat(txt.replace(/[^0-9.]/g, ""));
            if (!isNaN(num)) likeCount = Math.round(num * mult);
        }
    }
    var author = makeAuthor(handle, name, avatar);

    if (videoEl || videoLink || broadcastMatch) {
        var src = null;
        if (videoEl) {
            src = videoEl.getAttribute("src");
        } else if (videoLink) {
            src = videoLink.getAttribute("href");
        } else if (broadcastMatch) {
            src = "https://x.com/i/broadcasts/" + broadcastMatch[1];
        }

        if (src) {
            var vs;
            if (src.indexOf(".m3u8") >= 0 || src.indexOf("broadcasts") >= 0) {
                vs = new VideoSourceDescriptor([new HLSSource({ name: "HLS", url: src, duration: null })]);
            } else {
                vs = new VideoSourceDescriptor([new VideoUrlSource({ container: "video/mp4", name: "Video", url: src })]);
            }
            var thumbEl = doc.querySelector(".video-container img, .still-image img, [class*=video] img, img[src*=card_img]");
            var thumb = thumbEl ? thumbEl.getAttribute("src") : (imgs.length > 0 ? imgs[0] : null);
            return new PlatformVideoDetails({
                id: pid(id),
                name: text.substring(0, 100) || "Video",
                thumbnails: new Thumbnails([new Thumbnail(thumb, 0)]),
                author: author,
                url: tweetUrl,
                uploadDate: ts,
                duration: null,
                description: text,
                isLive: !!broadcastMatch,
                video: vs,
                rating: new RatingLikes(likeCount || 0)
            });
        }
    }

    return new PlatformPostDetails({
        id: pid(id),
        name: text.substring(0, 80) || "Post",
        author: author,
        datetime: ts,
        url: tweetUrl,
        rating: new RatingLikes(likeCount || 0),
        description: text.substring(0, 300),
        textType: Type.Text.Markdown,
        content: text,
        images: imgs,
        thumbnails: imgs.length > 0 ? [new Thumbnail(imgs[0], 0)] : []
    });
}

function fetchRSS(handle) {
    var resp;
    try { resp = httpGetNitter("/" + handle + "/rss"); } catch (e) { return { results: [], hasMore: false }; }
    if (!resp.isOk || !resp.body || resp.body.indexOf("<!") === 0 || /<html/i.test(resp.body))
        return { results: [], hasMore: false };

    var items = parseRSSItems(resp.body);
    var ch = parseRSSChannel(resp.body);
    var title = ch.title || "";
    var chName = title.split(" / ")[0] || title || handle;
    var avatar = ch.imageUrl || null;
    var results = [];

    for (var i = 0; i < items.length; i++) {
        try {
            var c = rssItemToContent(items[i], handle, chName, avatar);
            if (c) results.push(c);
        } catch (e) {}
    }

    return { results: results, hasMore: false };
}

function fetchSearch(path) {
    var resp = httpGetNitter(path);
    if (!resp.isOk) return { results: [], hasMore: false };

    var doc = domParser.parseFromString(resp.body, "text/html");
    var items = doc.querySelectorAll(".timeline-item, article, .tweet, .tweet-card, [class*=timeline-item], [class*=tweet-content]");
    var results = [];

    for (var i = 0; i < items.length; i++) {
        try {
            var el = items[i];
            var te = el.querySelector(".tweet-content, [class*=tweet-content], p");
            var text = te ? te.textContent.trim() : "";
            var le = el.querySelector("a.tweet-link, [class*=tweet-link], a[href*='/status/']");
            var link = le ? le.getAttribute("href") : null;
            var he = el.querySelector(".username, [class*=username]");
            var handle = he ? he.textContent.trim().replace("@", "") : null;
            if (!handle && link) {
                var m2 = link.match(/\/(\w+)\/status\//);
                if (m2) handle = m2[1];
            }
            if (!handle) continue;

            var ne = el.querySelector(".fullname, [class*=fullname]");
            var name = ne ? ne.textContent.trim() : handle;
            var ae = el.querySelector("img[src*=profile_images], img[src*=_400x400], img[src*=_200x200]");
            var avatar = ae ? ae.getAttribute("src") : null;
            var de = el.querySelector("time, [datetime]");
            var ts = de ? parseDate(de.getAttribute("datetime")) : null;
            var hasVid = el.querySelector(".video-container, video, [class*=video]") !== null
                || text.indexOf("/i/broadcasts/") >= 0;
            var ie = el.querySelectorAll("img[src*=/media/]:not([src*=amplify])");
            var imgs = [];
            for (var j = 0; j < ie.length; j++) {
                var s = ie[j].getAttribute("src");
                if (s) imgs.push(s);
            }
            var author = makeAuthor(handle, name, avatar);

            if (hasVid) {
                var srcEl = el.querySelector("video source");
                var src = srcEl ? srcEl.getAttribute("src") : null;
                if (src) {
                    var vs;
                    if (src.indexOf(".m3u8") >= 0) {
                        vs = new VideoSourceDescriptor([new HLSSource({ name: "HLS", url: src, duration: null })]);
                    } else {
                        vs = new VideoSourceDescriptor([new VideoUrlSource({ container: "video/mp4", name: "Video", url: src })]);
                    }
                    var t2 = el.querySelector("img[src*=amplify], img[src*=video_thumb]");
                    var thumb = t2 ? t2.getAttribute("src") : (imgs.length > 0 ? imgs[0] : null);
                    results.push(new PlatformVideoDetails({
                        id: pid(handle + "_" + (link || text.substring(0, 20))),
                        name: text.substring(0, 100) || "Video",
                        thumbnails: new Thumbnails([new Thumbnail(thumb, 0)]),
                        author: author,
                        url: link || "#",
                        uploadDate: ts,
                        duration: null,
                        description: text,
                        isLive: false,
                        video: vs,
                        rating: null
                    }));
                    continue;
                }
                var t3 = el.querySelector("img[src*=amplify], img[src*=video_thumb], img[src*=card_img]");
                var thumb2 = t3 ? t3.getAttribute("src") : (imgs.length > 0 ? imgs[0] : null);
                results.push(new PlatformVideo({
                    id: pid(handle + "_" + (link || text.substring(0, 20))),
                    name: text.substring(0, 100) || "Video",
                    thumbnails: new Thumbnails([new Thumbnail(thumb2, 0)]),
                    author: author,
                    datetime: ts,
                    duration: null,
                    viewCount: null,
                    url: link || "#",
                    shareUrl: link || "#",
                    isLive: text.indexOf("/i/broadcasts/") >= 0
                }));
                continue;
            }

            results.push(new PlatformPostDetails({
                id: pid(handle + "_" + (link || text.substring(0, 20))),
                name: text.substring(0, 80) || "Post",
                author: author,
                datetime: ts,
                url: link || "#",
                rating: null,
                description: text.substring(0, 300),
                textType: Type.Text.Markdown,
                content: text,
                images: imgs,
                thumbnails: imgs.length > 0 ? [new Thumbnail(imgs[0], 0)] : []
            }));
        } catch (e) {}
    }

    return { results: results, hasMore: false };
}

class XFeedPager extends ContentPager {
    constructor(handle) {
        var data = fetchRSS(handle);
        super(data.results, data.hasMore);
    }

    nextPage() {
        this.hasMore = false;
        return this;
    }
}

class XSearchPager extends ContentPager {
    constructor(path) {
        var data = fetchSearch(path);
        super(data.results, data.hasMore);
    }

    nextPage() {
        this.hasMore = false;
        return this;
    }
}
