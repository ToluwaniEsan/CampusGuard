"""Brand registry (v2.5): the real domains that well-known brands send email from and link to.

Why: anyone can copy a brand's logo, wording and layout, so looking official earns nothing. What a
scammer cannot do is make the links in a fake email go to the real brand: the whole point of the
scam is to send the student somewhere the scammer controls. So:

  * an email FROM a brand's real domain whose links ALL stay with that brand (or with the mailing
    services brands use to send newsletters) gets a strong, bounded trust discount, unless it asks for
    secrets, gift cards, an upfront payment or personal details, or pairs a phone number with a charge;
  * an email whose sender NAME claims a brand but whose address is not one of that brand's domains
    gets a new red flag, "Pretends to be <brand>".

The list was written from general knowledge of the brands' public domains (not from any test inbox),
covers services US college students commonly receive mail from, and is mirrored in the JS engine.
"""
from __future__ import annotations

import re

# brand -> (display name, [registered domains], type hint)
BRANDS = {
    # social
    "facebook": ("Facebook", ["facebook.com", "facebookmail.com", "fb.com", "fbcdn.net", "meta.com", "metamail.com"], "social"),
    "instagram": ("Instagram", ["instagram.com", "cdninstagram.com"], "social"),
    "linkedin": ("LinkedIn", ["linkedin.com", "licdn.com", "lnkd.in"], "social"),
    "x": ("X (Twitter)", ["x.com", "twitter.com", "t.co"], "social"),
    "tiktok": ("TikTok", ["tiktok.com", "tiktokv.com"], "social"),
    "snapchat": ("Snapchat", ["snapchat.com", "snap.com"], "social"),
    "discord": ("Discord", ["discord.com", "discordapp.com", "discord.gg"], "social"),
    "reddit": ("Reddit", ["reddit.com", "redditmail.com", "redd.it"], "social"),
    "youtube": ("YouTube", ["youtube.com", "youtu.be"], "social"),
    "pinterest": ("Pinterest", ["pinterest.com", "pinimg.com"], "social"),
    "whatsapp": ("WhatsApp", ["whatsapp.com"], "social"),
    "threads": ("Threads", ["threads.net"], "social"),
    "twitch": ("Twitch", ["twitch.tv"], "social"),
    "quora": ("Quora", ["quora.com", "quoramail.com"], "social"),
    "nextdoor": ("Nextdoor", ["nextdoor.com"], "social"),
    "groupme": ("GroupMe", ["groupme.com"], "social"),
    "telegram": ("Telegram", ["telegram.org"], "social"),
    "bereal": ("BeReal", ["bereal.com"], "social"),
    "tumblr": ("Tumblr", ["tumblr.com"], "social"),
    # accounts, tech, storage
    "google": ("Google", ["google.com", "googlemail.com", "gstatic.com", "googleusercontent.com", "goo.gl", "g.co"], None),
    "microsoft": ("Microsoft", ["microsoft.com", "microsoftonline.com", "office.com", "office365.com", "outlook.com", "live.com",
                                "microsoft365.com", "sharepoint.com", "onedrive.com", "skype.com", "xbox.com", "aka.ms"], None),
    "apple": ("Apple", ["apple.com", "icloud.com", "me.com", "apple.news"], None),
    "amazon": ("Amazon", ["amazon.com", "a.co", "amazon.co.uk", "amazon.ca", "primevideo.com", "audible.com", "amazon.jobs"], None),
    "github": ("GitHub", ["github.com", "githubusercontent.com", "github.io"], None),
    "zoom": ("Zoom", ["zoom.us", "zoom.com"], None),
    "dropbox": ("Dropbox", ["dropbox.com", "dropboxmail.com"], None),
    "adobe": ("Adobe", ["adobe.com", "adobesign.com"], None),
    "docusign": ("DocuSign", ["docusign.com", "docusign.net"], None),
    "okta": ("Okta", ["okta.com"], None),
    "duo": ("Duo", ["duosecurity.com", "duo.com"], None),
    "slack": ("Slack", ["slack.com", "slackhq.com"], None),
    "notion": ("Notion", ["notion.so", "notion.com"], None),
    "canva": ("Canva", ["canva.com"], None),
    "openai": ("OpenAI", ["openai.com", "chatgpt.com"], None),
    "anthropic": ("Anthropic", ["anthropic.com", "claude.ai"], None),
    "grammarly": ("Grammarly", ["grammarly.com"], None),
    "yahoo": ("Yahoo", ["yahoo.com", "yahoo.net"], None),
    "proton": ("Proton", ["proton.me", "protonmail.com"], None),
    "samsung": ("Samsung", ["samsung.com", "samsungusa.com"], None),
    "intuit": ("Intuit", ["intuit.com", "turbotax.com", "creditkarma.com", "mint.com", "quickbooks.com"], None),
    # streaming and media
    "spotify": ("Spotify", ["spotify.com", "spotifymail.com"], None),
    "netflix": ("Netflix", ["netflix.com", "nflxext.com"], None),
    "hulu": ("Hulu", ["hulu.com"], None),
    "disney": ("Disney", ["disney.com", "disneyplus.com", "go.com", "espn.com"], None),
    "max": ("Max", ["max.com", "hbomax.com"], None),
    "paramount": ("Paramount+", ["paramountplus.com", "paramount.com"], None),
    "peacock": ("Peacock", ["peacocktv.com"], None),
    "pandora": ("Pandora", ["pandora.com"], None),
    "nytimes": ("The New York Times", ["nytimes.com", "nyt.com"], None),
    "wsj": ("The Wall Street Journal", ["wsj.com", "dowjones.com"], None),
    "washingtonpost": ("The Washington Post", ["washingtonpost.com"], None),
    "cnn": ("CNN", ["cnn.com"], None),
    "medium": ("Medium", ["medium.com"], None),
    "substack": ("Substack", ["substack.com"], None),
    "patreon": ("Patreon", ["patreon.com"], None),
    # money
    "paypal": ("PayPal", ["paypal.com", "paypal.me", "paypalobjects.com"], None),
    "venmo": ("Venmo", ["venmo.com"], None),
    "cashapp": ("Cash App", ["cash.app", "square.com", "squareup.com"], None),
    "zelle": ("Zelle", ["zellepay.com"], None),
    "chase": ("Chase", ["chase.com", "jpmorgan.com", "jpmorganchase.com"], None),
    "bankofamerica": ("Bank of America", ["bankofamerica.com", "bofa.com", "merrilledge.com"], None),
    "wellsfargo": ("Wells Fargo", ["wellsfargo.com", "wf.com"], None),
    "citi": ("Citi", ["citi.com", "citibank.com"], None),
    "capitalone": ("Capital One", ["capitalone.com"], None),
    "discover": ("Discover", ["discover.com"], None),
    "amex": ("American Express", ["americanexpress.com", "aexp.com"], None),
    "usaa": ("USAA", ["usaa.com"], None),
    "sofi": ("SoFi", ["sofi.com"], None),
    "chime": ("Chime", ["chime.com"], None),
    "acorns": ("Acorns", ["acorns.com"], None),
    "robinhood": ("Robinhood", ["robinhood.com"], None),
    "coinbase": ("Coinbase", ["coinbase.com"], None),
    "nerdwallet": ("NerdWallet", ["nerdwallet.com"], None),
    "experian": ("Experian", ["experian.com"], None),
    "navyfederal": ("Navy Federal", ["navyfederal.org"], None),
    "regions": ("Regions", ["regions.com"], None),
    "truist": ("Truist", ["truist.com"], None),
    "pnc": ("PNC", ["pnc.com"], None),
    "usbank": ("U.S. Bank", ["usbank.com"], None),
    "fidelity": ("Fidelity", ["fidelity.com"], None),
    "schwab": ("Charles Schwab", ["schwab.com"], None),
    "affirm": ("Affirm", ["affirm.com"], None),
    "klarna": ("Klarna", ["klarna.com"], None),
    "afterpay": ("Afterpay", ["afterpay.com"], None),
    "geico": ("GEICO", ["geico.com"], None),
    "progressive": ("Progressive", ["progressive.com"], None),
    "statefarm": ("State Farm", ["statefarm.com"], None),
    "allstate": ("Allstate", ["allstate.com"], None),
    # shopping, food, delivery
    "walmart": ("Walmart", ["walmart.com"], None),
    "target": ("Target", ["target.com"], None),
    "bestbuy": ("Best Buy", ["bestbuy.com"], None),
    "ebay": ("eBay", ["ebay.com"], None),
    "etsy": ("Etsy", ["etsy.com"], None),
    "shein": ("SHEIN", ["shein.com"], None),
    "temu": ("Temu", ["temu.com"], None),
    "aliexpress": ("AliExpress", ["aliexpress.com"], None),
    "nike": ("Nike", ["nike.com"], None),
    "adidas": ("adidas", ["adidas.com"], None),
    "costco": ("Costco", ["costco.com"], None),
    "homedepot": ("The Home Depot", ["homedepot.com"], None),
    "lowes": ("Lowe's", ["lowes.com"], None),
    "ikea": ("IKEA", ["ikea.com"], None),
    "wayfair": ("Wayfair", ["wayfair.com"], None),
    "chewy": ("Chewy", ["chewy.com"], None),
    "sephora": ("Sephora", ["sephora.com"], None),
    "ulta": ("Ulta Beauty", ["ulta.com"], None),
    "macys": ("Macy's", ["macys.com"], None),
    "kohls": ("Kohl's", ["kohls.com"], None),
    "oldnavy": ("Old Navy", ["oldnavy.com", "gap.com", "gapinc.com"], None),
    "hm": ("H&M", ["hm.com"], None),
    "zara": ("Zara", ["zara.com"], None),
    "asos": ("ASOS", ["asos.com"], None),
    "doordash": ("DoorDash", ["doordash.com"], None),
    "ubereats": ("Uber", ["uber.com", "ubereats.com"], None),
    "grubhub": ("Grubhub", ["grubhub.com"], None),
    "instacart": ("Instacart", ["instacart.com"], None),
    "starbucks": ("Starbucks", ["starbucks.com"], None),
    "dominos": ("Domino's", ["dominos.com"], None),
    "chipotle": ("Chipotle", ["chipotle.com"], None),
    "mcdonalds": ("McDonald's", ["mcdonalds.com"], None),
    "chickfila": ("Chick-fil-A", ["chick-fil-a.com"], None),
    "fedex": ("FedEx", ["fedex.com"], None),
    "ups": ("UPS", ["ups.com"], None),
    "usps": ("USPS", ["usps.com"], None),
    "dhl": ("DHL", ["dhl.com"], None),
    # travel and phones
    "lyft": ("Lyft", ["lyft.com"], None),
    "airbnb": ("Airbnb", ["airbnb.com"], None),
    "booking": ("Booking.com", ["booking.com"], None),
    "expedia": ("Expedia", ["expedia.com"], None),
    "delta": ("Delta", ["delta.com"], None),
    "american": ("American Airlines", ["aa.com"], None),
    "united": ("United", ["united.com"], None),
    "southwest": ("Southwest", ["southwest.com", "luv.southwest.com"], None),
    "marriott": ("Marriott", ["marriott.com"], None),
    "hilton": ("Hilton", ["hilton.com"], None),
    "tmobile": ("T-Mobile", ["t-mobile.com"], None),
    "verizon": ("Verizon", ["verizon.com", "verizonwireless.com"], None),
    "att": ("AT&T", ["att.com", "att.net"], None),
    "xfinity": ("Xfinity", ["xfinity.com", "comcast.net", "comcast.com"], None),
    "spectrum": ("Spectrum", ["spectrum.com", "spectrum.net", "charter.com"], None),
    "mintmobile": ("Mint Mobile", ["mintmobile.com"], None),
    # school, jobs, government
    "canvas": ("Canvas", ["instructure.com", "canvaslms.com"], None),
    "blackboard": ("Blackboard", ["blackboard.com", "anthology.com"], None),
    "handshake": ("Handshake", ["joinhandshake.com"], None),
    "indeed": ("Indeed", ["indeed.com", "indeedemail.com"], None),
    "glassdoor": ("Glassdoor", ["glassdoor.com"], None),
    "ziprecruiter": ("ZipRecruiter", ["ziprecruiter.com"], None),
    "dice": ("Dice", ["dice.com"], None),
    "workday": ("Workday", ["myworkday.com", "workday.com", "myworkdayjobs.com"], None),
    "collegeboard": ("College Board", ["collegeboard.org"], None),
    "quizlet": ("Quizlet", ["quizlet.com"], None),
    "chegg": ("Chegg", ["chegg.com"], None),
    "coursera": ("Coursera", ["coursera.org"], None),
    "edx": ("edX", ["edx.org"], None),
    "duolingo": ("Duolingo", ["duolingo.com"], None),
    "studentaid": ("Federal Student Aid", ["studentaid.gov", "fafsa.gov", "ed.gov"], None),
    "irs": ("IRS", ["irs.gov"], None),
    "ssa": ("Social Security", ["ssa.gov"], None),
    "eventbrite": ("Eventbrite", ["eventbrite.com"], None),
    "calendly": ("Calendly", ["calendly.com"], None),
    "ticketmaster": ("Ticketmaster", ["ticketmaster.com", "livenation.com"], None),
    "stubhub": ("StubHub", ["stubhub.com"], None),
    "cvs": ("CVS", ["cvs.com"], None),
    "walgreens": ("Walgreens", ["walgreens.com"], None),
    # games
    "steam": ("Steam", ["steampowered.com", "steamcommunity.com"], None),
    "epicgames": ("Epic Games", ["epicgames.com"], None),
    "playstation": ("PlayStation", ["playstation.com", "sony.com"], None),
    "nintendo": ("Nintendo", ["nintendo.com"], None),
    "activision": ("Activision", ["activision.com"], None),
    "ea": ("EA", ["ea.com"], None),
    "riot": ("Riot Games", ["riotgames.com"], None),
    "roblox": ("Roblox", ["roblox.com"], None),
    "blizzard": ("Blizzard", ["blizzard.com", "battle.net"], None),
}

# Services brands send newsletters through, link trackers and mail-security link rewriters: a link here
# still belongs to the sender (the trackers redirect to the sender's own site).
SENDING_SERVICES = [
    "sendgrid.net", "sendgrid.com", "mailchimp.com", "list-manage.com", "mcsv.net", "mailchi.mp", "rs6.net", "constantcontact.com",
    "exacttarget.com", "createsend.com", "createsend1.com", "hubspotlinks.com", "hubspotemail.net", "hs-sites.com", "hubspot.com",
    "mktomail.com", "mkto.com", "awstrack.me", "amazonses.com", "sparkpostmail.com", "mailgun.org", "mandrillapp.com",
    "klclick.com", "klclick1.com", "klclick2.com", "klclick3.com", "klaviyomail.com", "klaviyo.com", "customeriomail.com",
    "sailthru.com", "braze.com", "brazeplatform.com", "iterable.com", "emarsys.net", "salesforce.com", "pardot.com",
    "safelinks.protection.outlook.com", "urldefense.com", "urldefense.proofpoint.com", "mimecastprotect.com",
    "doubleclick.net", "app.link", "branch.io", "page.link", "smart.link", "cloudfront.net", "akamaihd.net",
    "googleapis.com", "sng.link", "onelink.me", "adj.st", "litmus.com", "liveclicker.net", "movable-ink-7158.com", "movableink.com", "attentivemobile.com",
]

BRAND_DOMAIN = {d: k for k, (_, ds, _) in BRANDS.items() for d in ds}
BRAND_NAMES = {k: v[0] for k, v in BRANDS.items()}
BRAND_TYPE = {k: v[2] for k, v in BRANDS.items() if v[2]}
# A display name claims a brand only when it contains the brand's FULL name (or a listed alias) as whole
# words. Single words that are also ordinary words or common company names are left out on purpose:
# a false "Pretends to be" flag on real mail is worse than a missed claim (the content still decides).
_ALIASES = {"x": ["twitter"], "homedepot": ["home depot"], "oldnavy": ["old navy", "gap"], "studentaid": ["federal student aid", "fafsa"],
            "irs": ["internal revenue service", "irs"], "ssa": ["social security administration"], "ups": ["ups"], "usps": ["usps", "us postal service", "u.s. postal service"],
            "dhl": ["dhl"], "fedex": ["fedex"], "cvs": ["cvs pharmacy"], "hm": ["h&m"], "ea": ["electronic arts"], "amex": ["american express", "amex"],
            "american": ["american airlines"], "united": ["united airlines"], "delta": ["delta air lines", "delta airlines"],
            "chase": ["chase bank"], "canvas": ["canvas lms", "instructure"], "ubereats": ["uber", "uber eats"], "cashapp": ["cash app"],
            "microsoft": ["microsoft", "outlook", "office 365", "microsoft 365", "onedrive"], "apple": ["apple", "icloud", "apple id"],
            "google": ["google", "gmail"], "amazon": ["amazon", "prime video", "audible"], "facebook": ["facebook", "meta"]}
_NO_CLAIM = {"max", "target", "discover", "regions", "spectrum", "indeed", "notion", "threads", "medium", "dice", "workday",
             "booking", "united", "american", "delta", "chase", "canvas", "x", "proton", "affirm", "chime", "acorns", "ea"}
BRAND_CLAIM_RX = {}
for _k, (_name, _ds, _t) in BRANDS.items():
    _names = list(_ALIASES.get(_k, []))
    if _k not in _NO_CLAIM:
        _names.append(_name)
    _names = [n for n in dict.fromkeys(n.lower() for n in _names) if len(n) >= 3]
    if _names:
        BRAND_CLAIM_RX[_k] = re.compile(r"(?<![a-z0-9])(" + "|".join(re.escape(n) for n in _names) + r")(?![a-z0-9])", re.I)


# Companies that link to each other's sites in ordinary mail (an Instagram notice linking to Facebook).
BRAND_FAMILIES = [["facebook", "instagram", "whatsapp", "threads"], ["google", "youtube"], ["microsoft", "linkedin"]]
BRAND_FAMILY = {b: fam[0] for fam in BRAND_FAMILIES for b in fam}


def brand_of_domain(registered: str) -> str:
    """The brand whose real domain this is, or ''."""
    return BRAND_DOMAIN.get((registered or "").lower(), "")


def brand_claimed(display_name: str) -> str:
    """The brand a sender's display name claims to be, or ''. Only the display name is checked:
    email bodies mention brands all the time (\"pay with PayPal\"), names on the From line do not."""
    name = (display_name or "").strip()
    if not name:
        return ""
    for k, rx in BRAND_CLAIM_RX.items():
        if rx.search(name):
            return k
    return ""


def link_belongs(link_domain: str, brand: str) -> bool:
    if not link_domain:
        return True
    if link_domain in SENDING_SERVICES:
        return True
    owner = BRAND_DOMAIN.get(link_domain)
    return owner == brand or (owner is not None and BRAND_FAMILY.get(owner, owner) == BRAND_FAMILY.get(brand, brand))
