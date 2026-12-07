/*
 * CampusGuard engine (JavaScript) — a 1:1 port of campusguard/predict.py.
 *
 * Runs the trained model entirely in the browser: the pasted message never leaves the
 * device, nothing is stored, and links are only read as text (never visited).
 * Parity with the Python reference is checked by tests/parity_test.js.
 *
 * Usage:  const cg = CampusGuardEngine.create(CG_MODEL);  const r = cg.analyze(text, sender);
 */
(function (root) {
  "use strict";

  // ---------------------------------------------------------------- python-compatible helpers
  function pyRound(x, nd) {
    if (!isFinite(x)) return x;
    if (!nd) {
      const f = Math.floor(x), d = x - f;
      if (Math.abs(d - 0.5) < 1e-12) return (f % 2 === 0) ? f : f + 1;
      return Math.round(x);
    }
    return Number(x.toFixed(nd));
  }
  function rx(src, flags) {
    return new RegExp(src, (flags || "").replace(/[^im]/g, "") + "g");
  }
  function rx1(src, flags) { // non-global
    return new RegExp(src, (flags || "").replace(/[^im]/g, ""));
  }
  function stripChars(s, chars) {
    let a = 0, b = s.length;
    while (a < b && chars.indexOf(s[a]) !== -1) a++;
    while (b > a && chars.indexOf(s[b - 1]) !== -1) b--;
    return s.slice(a, b);
  }
  function pyStrip(s) { return s.replace(/^[\s\x1c-\x1f\x85]+|[\s\x1c-\x1f\x85]+$/g, ""); }
  function finditer(re, text) {
    const out = [];
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text)) !== null) {
      out.push(m);
      if (m[0].length === 0) re.lastIndex++;
    }
    return out;
  }
  function count(s, sub) { return s.split(sub).length - 1; }
  function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
  function rfindBefore(text, ch, i) { // python text.rfind(ch, 0, i)
    if (i <= 0) return -1;
    return text.lastIndexOf(ch, i - 1);
  }

  function create(M) {
    const MM = M.message_model, UM = M.url_model, C = M.config, INF = M.infer;
    const P = {};
    for (const k in M.patterns) P[k] = rx(M.patterns[k][0], M.patterns[k][1]);
    const URL_FULL = rx1("^(?:" + M.patterns.url[0] + ")$", "i");
    const EMAIL_FULL = rx1("^(?:" + M.patterns.email[0] + ")$", "i");
    const EMAIL_ONE = rx1(M.patterns.email[0], "i");
    const ENTITY_RE = /&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z0-9]{2,8});/gi;
    const TOKEN_RE = new RegExp(MM.token_src, "g");
    const N_TEXT = MM.n_text !== undefined ? MM.n_text : MM.n_words;   // engineered red flags start here
    const CHAR = MM.char || null;                                          // v2.3 letter groups
    const cvocab = new Map();
    if (CHAR) CHAR.terms.forEach((g, i) => cvocab.set(g, i));
    const FOLD = M.fold || {};
    const LEET = M.leet || {};
    const EVIDENCE_STOP = new Set(INF.evidence_stop || []);
    const TEXT_FLAGS = M.text_flags.map(f => ({ name: f.name, label: f.label, why: f.why, res: f.patterns.map(p => rx(p, "i")) }));
    const FLAG_NAMES = TEXT_FLAGS.map(f => f.name);
    const NEG = rx1(M.negation_src, "i");
    const URL_FLAG_NAMES = ["url_ip_host", "url_lookalike", "url_many_subdomains", "url_shortener",
      "url_suspicious_tld", "url_at_or_redirect", "url_sensitive_words", "url_non_campus_official"];
    const ENG = MM.engineered;
    const vocab = new Map();
    MM.terms.forEach((t, i) => vocab.set(t, i));
    const brandKeys = Object.keys(C.trusted_brands);
    const brandVals = brandKeys.map(k => C.trusted_brands[k]);
    const trustedAll = C.trusted_campus_domains.concat(brandKeys);
    // v2.5 brand registry (mirrors campusguard/brands.py)
    const BR = M.brands || { domain: {}, names: {}, sending_services: [], claim_rx: {}, discount: 0, pull: 0, risky_flags: [] };
    const BR_CLAIM = Object.keys(BR.claim_rx).map(k => [k, new RegExp(BR.claim_rx[k], "i")]);
    const brandOfDomain = d => (d && Object.prototype.hasOwnProperty.call(BR.domain, d.toLowerCase())) ? BR.domain[d.toLowerCase()] : "";
    function brandClaimed(name) {
      name = pyStrip(name || "");
      if (!name) return "";
      for (const [k, rx] of BR_CLAIM) if (rx.test(name)) return k;
      return "";
    }
    const fam = b => (BR.family && BR.family[b]) || b;
    function linkBelongs(d, brand) {
      if (!d || BR.sending_services.indexOf(d) !== -1) return true;
      const owner = brandOfDomain(d);
      return owner === brand || (owner !== "" && fam(owner) === fam(brand));
    }
    const SHOUT = /\b[A-Z]{4,}(?:\s+[A-Z]{2,})+\b|!{2,}/g;
    const DISPLAY = /^\s*"?([^"<]*?)"?\s*</;
    const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;
    const IP_ODD = /^(0x[0-9a-f]+|\d+)(\.(0x[0-9a-f]+|\d+)){3}$/i;
    const FILE_RX = /\.(php|html?|asp|aspx|cgi|exe|zip)\b/i;
    const SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;
    const BARE2 = /^([a-z][a-z0-9+.-]*:\/\/)?[\w-]+(\.[\w-]+)*\.[a-z]{2,}\.?(:\d+)?(\/\S*)?$|^[a-z][a-z0-9+.-]*:\/\/\S+$/i;

    // PSL
    const pslNormal = new Set(), pslWild = new Set(), pslExc = new Set();
    for (const r of M.psl) {
      if (r[0] === "!") pslExc.add(r.slice(1));
      else if (r.startsWith("*.")) pslWild.add(r.slice(2));
      else pslNormal.add(r);
    }
    function splitHost(host) {
      host = stripChars((host || ""), ".").toLowerCase();
      if (!host) return ["", "", ""];
      const labels = host.split(".");
      let sl = 0;
      for (let i = 0; i < labels.length; i++) {
        const cand = labels.slice(i).join(".");
        if (pslExc.has(cand)) { sl = labels.length - i - 1; break; }
        if (pslNormal.has(cand)) { sl = labels.length - i; break; }
        const parent = labels.slice(i + 1).join(".");
        if (parent && pslWild.has(parent)) { sl = labels.length - i; break; }
      }
      if (sl === 0) sl = labels.length > 1 ? 1 : 0;
      if (sl >= labels.length) return ["", "", labels.join(".")];
      const suffix = sl ? labels.slice(labels.length - sl).join(".") : "";
      const domain = labels[labels.length - sl - 1];
      const sub = labels.slice(0, labels.length - sl - 1).join(".");
      return [sub, domain, suffix];
    }

    // ------------------------------------------------------------ preprocess
    function unescape(text) {
      return text.replace(ENTITY_RE, function (m0, e) {
        const el = e.toLowerCase();
        try {
          if (el.startsWith("#x")) return String.fromCodePoint(parseInt(el.slice(2), 16));
          if (el.startsWith("#")) return String.fromCodePoint(parseInt(el.slice(1), 10));
        } catch (err) { return m0; }
        return Object.prototype.hasOwnProperty.call(M.entities, el) ? M.entities[el] : m0;
      });
    }
    function sub(name, rep, t) { P[name].lastIndex = 0; return t.replace(P[name], rep); }
    // v2.6: Outlook Safe Links, Proofpoint and Google redirects -> the real link (mirrors preprocess.unwrap_url)
    const WRAPPERS = (M.url_wrappers || []).map(src => rx1(src, "i"));
    function unwrapUrl(u) {
      for (let k = 0; k < 2; k++) {
        let changed = false;
        for (const re of WRAPPERS) {
          const m = re.exec(u);
          if (m) {
            const inner = m[1].replace(/%([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
            if (/^https?:\/\//i.test(inner)) { u = inner; changed = true; break; }
          }
        }
        if (!changed) return u;
      }
      return u;
    }
    function normaliseRaw(text) {
      if (typeof text !== "string") return "";
      let t = text.split("\r\n").join("\n");
      t = sub("script_style", " ", t);
      t = sub("tag", " ", t);
      t = unescape(t);
      t = sub("zero_width", "", t);
      t = sub("uni_space", " ", t);
      t = sub("url", m0 => unwrapUrl(m0), t);
      if (P.spaced_word) t = sub("spaced_word", m0 => m0.replace(/[^A-Za-z]/g, ""), t);
      t = sub("header_line", " ", t);
      t = sub("header_token", " ", t);
      t = sub("footer", " ", t);
      t = sub("apos_split", "$1'$2", t);
      t = sub("space_before_punct", "$1", t);
      t = sub("space_after_punct", "$1", t);
      t = sub("multi_space", " ", t);
      t = sub("multi_newline", "\n\n", t);
      return pyStrip(t);
    }
    function foldText(text) {
      let o = "";
      for (let i = 0; i < text.length; i++) { const c = text[i]; o += Object.prototype.hasOwnProperty.call(FOLD, c) ? FOLD[c] : c; }
      return P.leet ? sub("leet", m0 => LEET[m0], o) : o;
    }
    function cleanForTfidf(norm) {
      let t = foldText(norm);
      t = sub("email", " emailtoken ", t);
      t = sub("url", " urltoken ", t);
      t = sub("source_names", " ", t);
      t = sub("money", " moneytoken ", t);
      t = sub("digits", " 0 ", t);
      t = sub("non_ascii", " ", t);
      t = sub("whitespace", " ", t.toLowerCase());
      return pyStrip(t);
    }

    // ------------------------------------------------------------ URL structure
    function homoglyph(s) { let o = ""; for (const c of s) o += (C.homoglyph[c] || c); return o; }
    function isIp(host) {
      const h = stripChars(host, "[]");
      if (IPV4.test(h)) return h.split(".").every(p => parseInt(p, 10) <= 255);
      if (h.indexOf(":") !== -1) {
        if (!/^[0-9a-f:.]+$/i.test(h)) return false;
        const dbl = count(h, "::");
        if (dbl > 1) return false;
        const groups = h.split(":").filter(g => g !== "");
        return dbl === 1 ? groups.length <= 7 : groups.length === 8;
      }
      return IP_ODD.test(h) || (/^[0-9]+$/.test(h) && h.length >= 8);
    }
    function lev(a, b) {
      if (a === b) return 0;
      if (Math.abs(a.length - b.length) > 2) return 3;
      let prev = []; for (let j = 0; j <= b.length; j++) prev.push(j);
      for (let i = 1; i <= a.length; i++) {
        const cur = [i];
        for (let j = 1; j <= b.length; j++) cur.push(Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] !== b[j - 1] ? 1 : 0)));
        prev = cur;
      }
      return prev[b.length];
    }
    function entropy(s) {
      if (!s) return 0;
      const c = new Map();
      for (const ch of s) c.set(ch, (c.get(ch) || 0) + 1);
      const n = [...s].length;
      let e = 0;
      for (const v of c.values()) e += v / n * Math.log2(v / n);
      return -e;
    }
    function parseUrl(url) {
      let u = stripChars(pyStrip(url), ".,;:!?)]}>\"'");
      u = u.replace(/^hxxp/i, "http");
      if (!SCHEME.test(u)) u = "http://" + u;
      const rest = u.slice(u.indexOf("://") + 3);
      let cut = rest.length;
      for (const ch of "/?#") { const i = rest.indexOf(ch); if (i !== -1 && i < cut) cut = i; }
      const authority = rest.slice(0, cut), tail = rest.slice(cut);
      let host = authority.slice(authority.lastIndexOf("@") + 1), port = "";
      if (host.startsWith("[")) {
        const end = host.indexOf("]");
        port = (end !== -1 && host.slice(end + 1, end + 2) === ":") ? host.slice(end + 2) : "";
        host = end !== -1 ? host.slice(1, end) : host;
      } else if (count(host, ":") === 1) {
        const p = host.split(":"); host = p[0]; port = p[1];
      }
      let path = tail, query = "";
      if (path.indexOf("#") !== -1) path = path.slice(0, path.indexOf("#"));
      if (path.indexOf("?") !== -1) { query = path.slice(path.indexOf("?") + 1); path = path.slice(0, path.indexOf("?")); }
      return [rest, stripChars(host.toLowerCase(), "."), port, path, query];
    }
    const ATTACK = C.attack_words || [];
    function attackPart(rem) {
      rem = stripChars(rem, "-.0123456789");
      return rem === "" || ATTACK.indexOf(rem) !== -1 || ATTACK.some(w => w.length >= 3 && (rem.startsWith(w) || rem.endsWith(w)));
    }
    function lookalikeOf(sld, sub_, registered) {
      if (!registered || trustedAll.indexOf(registered) !== -1 || brandOfDomain(registered)) return "";
      const tld = registered.split(".").pop();
      const riskyHost = C.suspicious_tlds.indexOf(tld) !== -1 || (C.free_hosts || []).indexOf(registered) !== -1 ||
        sld.indexOf("-") !== -1 || C.sensitive_url_words.some(w => sld.indexOf(w) !== -1);
      const sldH = homoglyph(sld).split("rn").join("m").split("vv").join("w");
      const sldN = sldH.split("-").join("");
      const subH = homoglyph(sub_.toLowerCase());
      const subTokens = subH.split(/[.-]/).filter(Boolean);
      for (const dom of trustedAll) {
        const base = dom.split(".")[0];
        if (base.length < 4 && base !== "aamu") continue;
        if (sldN.indexOf(base) !== -1 && sldN !== base && (sld.indexOf("-") !== -1 || attackPart(sldN.replace(base, "")))) return dom;
        if (sldN === base && (sld !== base || C.suspicious_tlds.indexOf(tld) !== -1)) return dom;
        if (base.length >= 6 && sldN.length >= 5 && sldN !== base && lev(sldN, base) <= (base.length < 9 ? 1 : 2)) return dom;
        if (subH.indexOf(dom) !== -1 || (subTokens.indexOf(base) !== -1 && riskyHost)) return dom;
      }
      for (const kw of C.lookalike_keywords) {
        if (sld.indexOf(kw) !== -1 || sub_.toLowerCase().indexOf(kw) !== -1) return stripChars(kw, "-");
      }
      return "";
    }
    function brandDistance(sld, registered) {
      const trusted = C.trusted_campus_domains.concat(brandKeys);
      if (!sld || trusted.indexOf(registered) !== -1) return 3;
      const sN = homoglyph(sld).split("-").join("");
      let best = 3;
      for (const dom of trusted) {
        const base = dom.split(".")[0];
        if (base.length < 4 && base !== "aamu") continue;
        best = Math.min(best, lev(sN, base));
      }
      return best;
    }
    function letterShape(sld) {
      let letters = 0, vow = 0, run = 0, best = 0;
      for (const c of sld) {
        const isL = c >= "a" && c <= "z", isV = "aeiou".indexOf(c) !== -1;
        if (isL) { letters++; if (isV) vow++; }
        if (isL && !isV) { run++; best = Math.max(best, run); } else run = 0;
      }
      return [letters ? vow / letters : 0, best];
    }
    function urlStruct(url) {
      const [rest, host, port, path, query] = parseUrl(url);
      const ip = host ? isIp(host) : false;
      let sub_, sld, suffix, registered;
      if (ip || !host) { sub_ = ""; sld = host; suffix = ""; registered = host; }
      else { [sub_, sld, suffix] = splitHost(host); registered = suffix ? sld + "." + suffix : sld; }
      const tldParts = suffix ? suffix.split(".") : [""];
      const tld = tldParts[tldParts.length - 1];
      const subParts = sub_.split(".").filter(s => s && s !== "www");
      const lowerRest = rest.toLowerCase();
      const pathQ = (path + (query ? "?" + query : "")).toLowerCase();
      const hostTokens = host.split(/[.-]/).filter(Boolean);
      const look = ip ? "" : lookalikeOf(sld, sub_, registered);
      let digits = 0; for (const ch of rest) if (ch >= "0" && ch <= "9") digits++;
      let hostDigits = 0; for (const ch of host) if (ch >= "0" && ch <= "9") hostDigits++;
      let special = 0; for (const ch of "-_=&%~+") special += count(lowerRest, ch);
      const subL = sub_.toLowerCase();
      const [vowelRatio, consRun] = ip ? [0, 0] : letterShape(sld);
      let sldDigits = 0; if (!ip) for (const ch of sld) if (ch >= "0" && ch <= "9") sldDigits++;
      const freeHosts = C.free_hosts || [];
      return {
        host: host, registered_domain: registered, lookalike_target: look,
        ip_host: ip ? 1 : 0, lookalike: look ? 1 : 0, n_subdomains: subParts.length,
        shortener: (C.shorteners.indexOf(registered) !== -1 || C.shorteners.indexOf(host) !== -1) ? 1 : 0,
        suspicious_tld: C.suspicious_tlds.indexOf(tld) !== -1 ? 1 : 0,
        common_tld: ["com", "org", "net", "edu", "gov"].indexOf(tld) !== -1 ? 1 : 0,
        at_symbol: rest.indexOf("@") !== -1 ? 1 : 0,
        at_authority: rest.split(/[/?#]/)[0].indexOf("@") !== -1 ? 1 : 0,
        double_slash: rest.slice(1).indexOf("//") !== -1 ? 1 : 0,
        hyphen_host: count(host, "-"), digits_host: ip ? 0 : hostDigits,
        digit_ratio: digits / Math.max(rest.length, 1),
        punycode: host.indexOf("xn--") !== -1 ? 1 : 0,
        has_port: ["", "80", "443"].indexOf(port) === -1 ? 1 : 0,
        url_len: rest.length, host_len: host.length, path_depth: count(path, "/"),
        query_len: query.length, n_special: special, n_dots: count(host, "."),
        longest_host_token: hostTokens.reduce((a, t) => Math.max(a, t.length), 0),
        host_entropy: entropy(host),
        sensitive_words: C.sensitive_url_words.reduce((a, w) => a + (lowerRest.indexOf(w) !== -1 ? 1 : 0), 0),
        brand_in_path: brandVals.some(b => b.length > 4 && pathQ.indexOf(b) !== -1) ? 1 : 0,
        brand_in_sub: (brandVals.some(b => b.length > 4 && subL.indexOf(b) !== -1) || subL.indexOf("aamu") !== -1) ? 1 : 0,
        php_or_html: FILE_RX.test(pathQ) ? 1 : 0,
        campus_domain: C.trusted_campus_domains.indexOf(registered) !== -1 ? 1 : 0,
        trusted_brand: brandKeys.indexOf(registered) !== -1 ? 1 : 0,
        brand_dist: ip ? 3 : brandDistance(sld, registered),
        sld_len: ip ? 0 : sld.length,
        vowel_ratio: vowelRatio, consonant_run: consRun, digits_sld: sldDigits,
        tld_len: tld.length,
        n_params: query ? count(query, "&") + 1 : 0,
        path_hyphens: count(path, "-"),
        free_host: freeHosts.some(f => host === f || host.endsWith("." + f)) ? 1 : 0,
        throwaway_login: ((C.suspicious_tlds.indexOf(tld) !== -1 || freeHosts.some(f => host === f || host.endsWith("." + f))) &&
          C.sensitive_url_words.some(w => lowerRest.indexOf(w) !== -1)) ? 1 : 0,
      };
    }

    // ------------------------------------------------------------ message features
    function sentence(text, i) {
      const a = Math.max(rfindBefore(text, ".", i), rfindBefore(text, "!", i), rfindBefore(text, "?", i), rfindBefore(text, "\n", i)) + 1;
      const ends = [text.indexOf(".", i), text.indexOf("!", i), text.indexOf("?", i), text.indexOf("\n", i)].filter(x => x !== -1);
      return text.slice(a, ends.length ? Math.min(...ends) : text.length);
    }
    // v2.6: scam-awareness passages (mirrors features.awareness_zones)
    const AW = M.awareness || null;
    const AW_CUE = AW ? rx1(AW.cue, "i") : null, AW_ACT = AW ? rx1(AW.act, "i") : null;
    const AW_ACT_WORDS = AW ? rx1(AW.act_words, "i") : null, AW_IMP = AW ? rx1(AW.imperative, "i") : null;
    function awarenessZones(text) {
      const paras = []; let pos = 0;
      const re = /\n[ \t]*\n/g; let m;
      while ((m = re.exec(text)) !== null) { paras.push([pos, m.index]); pos = m.index + m[0].length; }
      paras.push([pos, text.length]);
      const zones = []; let carry = false;
      for (const [a, b] of paras) {
        const chunk = text.slice(a, b);
        if (!pyStrip(chunk)) continue;
        const hit = AW_CUE.test(chunk);
        if (hit || carry) zones.push([a, b]);
        carry = chunk.split("\n").some(l => l.replace(/\s+$/, "").endsWith(":") && AW_CUE.test(l));
      }
      return zones;
    }
    function lineAt(text, i) { const a = (i > 0 ? text.lastIndexOf("\n", i - 1) : -1) + 1; const b = text.indexOf("\n", i); return text.slice(a, b !== -1 ? b : text.length); }
    // v2.6: legal footers and words inside addresses (mirrors features.footer_zones / address_spans)
    const FT = M.footer || null, FT_CUE = FT ? rx(FT.cue, "i") : null;
    function footerZones(text) {
      const zones = [];
      if (!FT) return zones;
      FT_CUE.lastIndex = 0; let m;
      while ((m = FT_CUE.exec(text)) !== null) {
        if (m[0].length === 0) { FT_CUE.lastIndex++; continue; }
        const before = text.slice(0, m.index);
        const a = Math.max(before.lastIndexOf("\n"), before.lastIndexOf(". ") + 1, before.lastIndexOf("! ") + 1, before.lastIndexOf("? ") + 1) + 1;
        if (a < FT.min_pos * text.length) continue;
        if (zones.length && a < zones[zones.length - 1][1]) continue;
        const end = m.index + m[0].length;
        const e = /\n[ \t]*\n/.exec(text.slice(end));
        zones.push([a, e ? end + e.index : text.length]);
      }
      return zones;
    }
    function addressSpans(text) {
      return finditer(P.url, text).filter(m => !(m.index > 0 && text[m.index - 1] === "@")).map(m => [m.index, m.index + m[0].length]).concat(finditer(P.email, text).map(m => [m.index, m.index + m[0].indexOf("@")]));
    }
    function blankFooters(text) {
      for (const [a, b] of footerZones(text).reverse()) text = text.slice(0, a) + " ".repeat(b - a) + text.slice(b);
      return text;
    }
    function asksReader(text) {
      if (AW_ACT_WORDS.test(text)) return true;
      return text.split(/[.!?\n]/).some(x => AW_IMP.test(x));
    }
    function findTextFlags(text) {
      const out = {};
      const folded = foldText(text);   // same length: offsets point into text
      const zones = AW ? awarenessZones(folded) : [];
      const skip = footerZones(folded).concat(addressSpans(folded));
      for (const f of TEXT_FLAGS) {
        let spans = [];
        for (const re of f.res) {
          for (const m of finditer(re, folded)) {
            if (m[0].length === 0) continue;
            if (M.negated_flags.indexOf(f.name) !== -1 && NEG.test(sentence(folded, m.index))) continue;
            if (skip.some(([a, b]) => a <= m.index && m.index < b) && !AW_ACT_WORDS.test(lineAt(folded, m.index))) continue;
            if (AW && AW.flags.indexOf(f.name) !== -1 && zones.some(([a, b]) => a <= m.index && m.index < b) &&
                !AW_ACT.test(lineAt(folded, m.index)) && !AW_IMP.test(sentence(folded, m.index))) continue;
            spans.push([m.index, m.index + m[0].length, text.slice(m.index, m.index + m[0].length)]);
          }
        }
        spans.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
        const merged = [];
        for (const s of spans) { if (merged.length && s[0] < merged[merged.length - 1][1]) continue; merged.push(s); }
        out[f.name] = merged;
      }
      return out;
    }
    function extractUrls(text) {
      const out = [];
      for (const m of finditer(P.url, text)) {
        if ((m.index > 0 && text[m.index - 1] === "@") || text[m.index + m[0].length] === "@") continue;
        out.push([m.index, m.index + m[0].length, unwrapUrl(m[0])]);
      }
      return out;
    }
    function mentionsCampus(lower) { return C.campus_names.some(n => lower.indexOf(n) !== -1); }

    function messageFeatures(text) {
      const lower = text.toLowerCase();
      const tflags = findTextFlags(text);
      const urls = extractUrls(text);
      const structs = urls.map(([s, e, u]) => Object.assign({ url: u, start: s, end: e }, urlStruct(u)));
      const officialClaim = tflags.impersonation.length > 0 || mentionsCampus(lower);
      const urlEv = {}; URL_FLAG_NAMES.forEach(k => urlEv[k] = []);
      for (const st of structs) {
        const sp = [st.start, st.end, st.url];
        if (st.ip_host) urlEv.url_ip_host.push(sp);
        if (st.lookalike) urlEv.url_lookalike.push(sp);
        if (st.n_subdomains >= 3) urlEv.url_many_subdomains.push(sp);
        if (st.shortener) urlEv.url_shortener.push(sp);
        if (st.suspicious_tld) urlEv.url_suspicious_tld.push(sp);
        if (st.at_authority || st.double_slash) urlEv.url_at_or_redirect.push(sp);
        if (st.sensitive_words >= 1 && !(st.campus_domain || st.trusted_brand)) urlEv.url_sensitive_words.push(sp);
        if (mentionsCampus(lower) && !(st.campus_domain || st.trusted_brand)) urlEv.url_non_campus_official.push(sp);
      }
      const addr = finditer(P.email, text).map(m => [m.index, m.index + m[0].length, m[0]]);
      const free = addr.filter(a => C.free_mail.indexOf(a[2].split("@").pop().toLowerCase()) !== -1);
      const freemailOfficial = (officialClaim && free.length > 0) ? 1 : 0;
      let nl = 0, nu = 0;
      for (const c of text) { if (/[A-Za-z]/.test(c)) { nl++; if (c >= "A" && c <= "Z") nu++; } }
      const caps = nl ? nu / nl : 0;
      const fz = footerZones(text);
      const shout = finditer(SHOUT, text).filter(m => !fz.some(([a, b]) => a <= m.index && m.index < b)).map(m => [m.index, m.index + m[0].length, m[0]]);
      const shouting = Math.min(1, Math.max(0, (caps - 0.15) * 3)) + Math.min(shout.length, 5) / 5;
      const feats = {};
      FLAG_NAMES.forEach(n => feats[n] = Math.min(tflags[n].length, 5));
      URL_FLAG_NAMES.forEach(n => feats[n] = Math.min(urlEv[n].length, 3));
      feats.sender_freemail_official = freemailOfficial;
      feats.shouting = shouting;
      feats.n_urls = Math.log1p(urls.length);
      const evidence = Object.assign({}, tflags, urlEv, {
        sender_freemail_official: freemailOfficial ? free : [], shouting: shout, n_urls: urls });
      return { text, feats, evidence, structs };
    }

    const OFFICIAL_DISPLAY_WORDS = ["office", "aid", "help desk", "helpdesk", "it ", "services", "support", "admin",
      "department", "registrar", "bursar", "payroll", "security", "university", "team"];
    // v2.5: machine-made sender domains (mirrors features.random_domain)
    function letterPlausibility(word) {
      const w = word.toLowerCase().replace(/[^a-z]/g, "");
      if (w.length < 2) return 0;
      let t = 0;
      for (let i = 0; i + 1 < w.length; i++) t += C.letter_bigrams[w[i] + w[i + 1]];
      return t / (w.length - 1);
    }
    function randomDomain(sld, suffix) {
      if (!suffix) return "no_suffix";
      if (sld.length >= C.random_domain_min_len && /^[a-z]+$/i.test(sld) && letterPlausibility(sld) <= C.random_domain_cutoff) return "random";
      return "";
    }
    const HIDDEN_CHARS_RX = /[\u200b-\u200f\u2060\ufeff\u{E0000}-\u{E01EF}]/u;
    const MIXED_SCRIPT_RX = /(?:[a-zA-Z][\u0370-\u03ff\u0400-\u04ff]|[\u0370-\u03ff\u0400-\u04ff][a-zA-Z])/;
    const LOOSE_ADDR_RX = /<\s*([^\s<>@]+@[^\s<>@]+?)\s*>/;
    // v2.6: U.S. government domains (mirrors features.gov_domain); .edu is left out on purpose
    const govDomain = r => !!r && r.indexOf(".") !== -1 && (C.gov_suffixes || []).indexOf(r.split(".").pop()) !== -1;
    function splitRegistered(host) { const [sb, sld, suffix] = splitHost((host || "").toLowerCase()); return suffix ? sld + "." + suffix : sld; }
    function senderProfile(sender) {
      if (!sender || !pyStrip(sender)) return null;
      const dm = DISPLAY.exec(sender);
      const displayRaw = dm ? pyStrip(dm[1]) : "";
      const m = EMAIL_ONE.exec(sender);
      const prof = { raw: pyStrip(sender), display_name: displayRaw, address: "", local: "", host: "", subdomain: "", domain: "",
        freemail: false, official: false, lookalike: "", claims: [], official_words: [], hits: [] };
      const hidden = HIDDEN_CHARS_RX.test(displayRaw) || MIXED_SCRIPT_RX.test(displayRaw);
      if (!m) {
        const lm = LOOSE_ADDR_RX.exec(sender);
        if (lm) {
          const a = lm[1].toLowerCase();
          Object.assign(prof, { address: a, local: a.split("@")[0], host: a.split("@").pop(), domain: a.split("@").pop(),
            hits: [["sender_random_domain", a, "has no real domain ending"]] });
        }
        if (hidden) prof.hits = prof.hits.concat([["sender_hidden_chars", prof.address || displayRaw, "hidden or mixed-alphabet letters in the name"]]);
        return prof;
      }
      const addr = m[0].toLowerCase();
      const localRaw = addr.split("@")[0], dom = addr.split("@").pop();
      const [sb, sld, suffix] = splitHost(dom);
      const registered = suffix ? sld + "." + suffix : sld;
      const display = displayRaw.toLowerCase();
      const look = lookalikeOf(sld, sb, registered);
      const claimsCampus = mentionsCampus(display);
      const claimsBrand = brandVals.filter(b => b.length > 4 && display.split(" ").join("").indexOf(b) !== -1);
      const local = localRaw.split(".").join(" ").split("_").join(" ").split("-").join(" ") + " ";
      const words = [];
      OFFICIAL_DISPLAY_WORDS.filter(w => (display + " ").indexOf(w) !== -1).concat(C.official_local_words.filter(w => local.indexOf(w) !== -1))
        .forEach(w => { const t = pyStrip(w); if (words.indexOf(t) === -1) words.push(t); });
      const freemail = C.free_mail.indexOf(registered) !== -1;
      const gov = govDomain(registered);
      const trusted = C.trusted_campus_domains.indexOf(registered) !== -1 || brandKeys.indexOf(registered) !== -1 || !!brandOfDomain(registered) || gov;
      const hits = [];
      if (look) hits.push(["sender_lookalike", addr, look]);
      if (!trusted && !look && (claimsCampus || (claimsBrand.length && !freemail))) hits.push(["sender_display_mismatch", addr, display]);
      if (freemail && (claimsBrand.length || words.length)) hits.push(["sender_freemail", addr, display]);
      const rnd = (trusted || look) ? "" : randomDomain(sld, suffix);
      if (rnd) hits.push(["sender_random_domain", addr, rnd === "no_suffix" ? "has no real domain ending" : "domain name looks machine-made"]);
      if (hidden) hits.push(["sender_hidden_chars", addr, "hidden or mixed-alphabet letters in the name"]);
      prof.gov = gov;
      Object.assign(prof, { address: addr, local: localRaw, host: dom, subdomain: sb, domain: registered, freemail,
        official: trusted && !freemail, lookalike: look, claims: (claimsCampus ? ["AAMU"] : []).concat(claimsBrand), official_words: words, hits });
      return prof;
    }
    function senderRules(sender) { const p = senderProfile(sender); return p ? p.hits : []; }

    function buildSenderCheck(prof, effect, rate, content, fin, riskyRequest) {
      const P = x => pyRound(x * 100, 0);
      if (!prof) return { provided: false, summary: "No sender given. Add the From line to include it in the check.",
        content_score: pyRound(content, 4), final_score: pyRound(fin, 4), effect: "none", rate: 0, formula: "", checks: [] };
      const d = prof.domain, hn = prof.hits.map(h => h[0]);
      const checks = [];
      if (!prof.address) {
        checks.push({ id: "address", label: "Email address found", hit: true, detail: "No email address in the From line, so only the content counts" });
      } else {
        checks.push({ id: "lookalike", label: "Imitates a trusted domain", hit: hn.indexOf("sender_lookalike") !== -1,
          detail: prof.lookalike ? "@" + d + " imitates " + prof.lookalike : "@" + d + " doesn't imitate a trusted name" });
        let det;
        if (hn.indexOf("sender_display_mismatch") !== -1) det = 'Name says "' + prof.display_name + '" but the address is @' + d;
        else if (!prof.display_name) det = "No display name to compare";
        else det = "Name and address don't contradict each other";
        checks.push({ id: "display_mismatch", label: "Name doesn't match the address", hit: hn.indexOf("sender_display_mismatch") !== -1, detail: det });
        if (hn.indexOf("sender_freemail") !== -1) det = "@" + d + " is a personal mailbox, but the sender sounds official (" + prof.official_words.concat(prof.claims).join(", ") + ")";
        else if (prof.freemail) det = "@" + d + " is a personal mailbox, which is normal for a person";
        else det = "@" + d + " is not a personal mailbox";
        checks.push({ id: "freemail", label: "Official-sounding sender on a personal mailbox", hit: hn.indexOf("sender_freemail") !== -1, detail: det });
        if (hn.indexOf("sender_hidden_chars") !== -1)
          checks.push({ id: "hidden_chars", label: "Name hides look-alike letters", hit: true, detail: "The name uses invisible or other-alphabet letters" });
        if (hn.indexOf("sender_random_domain") !== -1) {
          const det = prof.hits.find(h => h[0] === "sender_random_domain")[2];
          checks.push({ id: "random_domain", label: "Made-up sending domain", hit: true, detail: "@" + d + " " + det });
        }
        checks.push({ id: "official", label: "On the trusted-domain list", hit: prof.official,
          detail: prof.official ? d + " is on the trusted list" : d + " is not on the trusted list" });
        if (prof.official) checks.push({ id: "risky_request", label: "Message asks for passwords, codes or money", hit: riskyRequest,
          detail: riskyRequest ? "Yes, so the official address earns no discount" : "No" });
      }
      const pc = P(content), pf = P(fin);
      let formula, summary;
      if (effect === "raise") { formula = pc + "% + " + rate.toFixed(2) + " \u00d7 (100% \u2212 " + pc + "%) = " + pf + "%";
        summary = "The sender looks suspicious, so it closes " + P(rate) + "% of the gap to 100%. The content still leads."; }
      else if (effect === "lower") { formula = pc + "% \u00d7 (1 \u2212 " + rate.toFixed(2) + ") = " + pf + "%";
        summary = "Official sender and only official links, so the risk drops by " + P(rate) + "%. That's the most a sender can lower it."; }
      else if (effect === "no_discount") { formula = pc + "% (no change)";
        summary = "The address is official, but the message asks for something risky, so it gets no discount. Real accounts get hacked."; }
      else if (effect === "brand" || effect === "gov") { formula = pc + "% (see the next step)";
        summary = (effect === "brand" ? "A known company's real domain" : "A U.S. government domain") +
          ", so the next step checks that every link goes back to it before lowering the risk."; }
      else if (effect === "official_links_elsewhere") { formula = pc + "% (no change)";
        summary = "The address is official, but some links go to other sites, so it gets no discount."; }
      else { formula = pc + "% (no change)"; summary = "Nothing unusual about the sender. The score comes from the content alone."; }
      return { provided: true, raw: prof.raw, display_name: prof.display_name, address: prof.address, local: prof.local, host: prof.host,
        subdomain: prof.subdomain, domain: d, checks, effect, rate, content_score: pyRound(content, 4), final_score: pyRound(fin, 4),
        formula, summary, max_raise: Math.max(...Object.values(INF.sender_pull)), max_lower: INF.trusted_sender_discount };
    }

    function flagMeta(name) {
      for (const f of TEXT_FLAGS) if (f.name === name) return [f.label, f.why];
      if (M.meta[name]) return M.meta[name];
      return [name, ""];
    }

    // ------------------------------------------------------------ model
    function analyzer(clean) {
      const toks = clean.match(TOKEN_RE) || [];
      const grams = toks.slice();
      for (let i = 0; i < toks.length - 1; i++) grams.push(toks[i] + " " + toks[i + 1]);
      return { toks, grams };
    }
    function charAnalyzer(clean) {
      const out = [];
      const ph = new Set(INF.placeholders);
      for (const tok of (clean.match(TOKEN_RE) || [])) {
        if (ph.has(tok) || tok.length < 3) continue;
        const w = " " + tok + " ";
        for (let n = CHAR.min_n; n <= CHAR.max_n; n++) for (let i = 0; i + n <= w.length; i++) out.push(w.slice(i, i + n));
      }
      return out;
    }
    function vectorise(clean, feats) {
      const { toks, grams } = analyzer(clean);
      const counts = new Map();
      for (const g of grams) { const j = vocab.get(g); if (j !== undefined) counts.set(j, (counts.get(j) || 0) + 1); }
      const vals = new Map();
      let ss = 0;
      for (const [j, c] of counts) { const v = (1 + Math.log(c)) * MM.idf[j]; vals.set(j, v); ss += v * v; }
      const norm = Math.sqrt(ss) || 1;
      const x = new Map();
      for (const [j, v] of vals) x.set(j, v / norm);
      if (CHAR) {
        const cc = new Map();
        for (const g of charAnalyzer(clean)) { const j = cvocab.get(g); if (j !== undefined) cc.set(j, (cc.get(j) || 0) + 1); }
        const cv = new Map(); let cs = 0;
        for (const [j, c] of cc) { const v = (1 + Math.log(c)) * CHAR.idf[j]; cv.set(j, v); cs += v * v; }
        const cn = Math.sqrt(cs) || 1;
        for (const [j, v] of cv) x.set(MM.n_words + j, v / cn * CHAR.weight);
      }
      ENG.forEach((name, k) => {
        const v = feats[name] / MM.eng_scale[k] * MM.eng_weight;
        if (v !== 0) x.set(N_TEXT + k, v);
      });
      return { x, toks, grams, counts };
    }
    const sigmoid = z => (z > -700 ? 1 / (1 + Math.exp(-z)) : 0);

    function treePredictExplain(x) {
      const contrib = new Array(x.length).fill(0);
      let total = UM.init;
      for (const t of UM.trees) {
        let node = 0;
        const val = t.v[0];
        if (UM.kind === "rf") total += UM.scale * val;
        while (t.l[node] !== -1) {
          const f = t.f[node];
          const nxt = x[f] <= t.t[node] ? t.l[node] : t.r[node];
          contrib[f] += UM.scale * (t.v[nxt] - t.v[node]);
          node = nxt;
        }
        if (UM.kind === "rf") total += UM.scale * (t.v[node] - val);
        else total += UM.scale * t.v[node];
      }
      const p = UM.kind === "gb" ? 1 / (1 + Math.exp(-total)) : total;
      return { p, contrib, logit: total };
    }

    function scoreUrl(url) {
      const st = urlStruct(url);
      const xv = UM.features.map(k => Number(st[k]));
      let { p, contrib } = treePredictExplain(xv);
      const order = contrib.map((c, i) => i).sort((a, b) => (contrib[b] - contrib[a]) || (a - b));
      let reasons = order.slice(0, 4).filter(i => contrib[i] > 0.05 && xv[i] > 0 && UM.features[i] !== "common_tld")
        .map(i => UM.labels[UM.features[i]]);
      const hard = [["ip_host", "Uses a raw IP address instead of a name"], ["lookalike", "Domain imitates a trusted name"],
        ["punycode", "Uses look-alike foreign characters (punycode)"], ["at_authority", "Contains '@', which can redirect the link"],
        ["shortener", "Shortened link hides the destination"]];
      for (const [k, lab] of hard.slice().reverse()) {
        if (st[k]) { const ix = reasons.indexOf(lab); if (ix !== -1) reasons.splice(ix, 1); reasons.unshift(lab); }
      }
      if (!st.at_authority && reasons.indexOf("Contains '@', which can redirect the link") !== -1)
        reasons.splice(reasons.indexOf("Contains '@', which can redirect the link"), 1);
      if (st.lookalike) reasons[reasons.indexOf("Domain imitates a trusted name")] = "Domain imitates " + st.lookalike_target;
      if (st.ip_host || st.lookalike || st.punycode) p = Math.max(p, 0.85);
      if (st.campus_domain && st.n_subdomains <= 2 && !st.at_authority) { p = Math.min(p, 0.1); reasons = ["Official campus domain"]; }
      else if (st.trusted_brand && !st.at_authority && st.n_subdomains <= 3) { p = Math.min(p, 0.2); reasons = ["Known trusted domain"]; }
      return {
        url, domain: st.registered_domain, risk_score: pyRound(p, 4), risky: p >= UM.threshold, reasons: reasons.slice(0, 5),
        parts: { host: st.host, registered_domain: st.registered_domain, subdomains: st.n_subdomains, ip_host: !!st.ip_host,
          lookalike_target: st.lookalike_target, shortener: !!st.shortener, suspicious_tld: !!st.suspicious_tld },
        _struct: st, _contrib: UM.features.map((f, i) => ({ feature: f, label: UM.labels[f], value: xv[i], contribution: contrib[i] })),
      };
    }

    function level(p) { return p >= MM.high_threshold ? "high" : p >= MM.threshold ? "medium" : "low"; }

    function wordContrib(contrib, clean) {
      const out = new Map();
      for (const [j, c] of contrib) if (j < MM.n_words) { const w = MM.terms[j]; out.set(w, (out.get(w) || 0) + c); }
      if (CHAR) {
        const ph = new Set(INF.placeholders);
        const perTok = [], total = new Map();
        for (const tok of (clean.match(TOKEN_RE) || [])) {
          if (ph.has(tok) || tok.length < 3) continue;
          const gs = charAnalyzer(tok);
          perTok.push([tok, gs]);
          for (const g of gs) total.set(g, (total.get(g) || 0) + 1);
        }
        for (const [tok, gs] of perTok) for (const g of gs) {
          const j = cvocab.get(g);
          if (j !== undefined && contrib.has(MM.n_words + j)) out.set(tok, (out.get(tok) || 0) + contrib.get(MM.n_words + j) / total.get(g));
        }
      }
      return out;
    }
    function severities(flags) {
      flags.sort((a, b) => b.contribution - a.contribution);
      const total = flags.reduce((a, f) => a + f.contribution, 0) || 1;
      for (const f of flags) {
        const share = f.contribution / total;
        if (f.flag === "suspicious_wording") {
          const c = f.contribution;
          f.severity = c >= INF.wording_high ? "High" : c >= INF.wording_medium ? "Medium" : "Low";
          continue;
        }
        f.severity = share >= 0.25 ? "High" : share >= 0.10 ? "Medium" : "Low";
        if (INF.floor_medium.indexOf(f.flag) !== -1 && f.severity === "Low") f.severity = "Medium";
      }
    }
    function buildFlags(contrib, x, text, evidence, clean) {
      const flags = [], highlights = [];
      ENG.forEach((name, k) => {
        const j = N_TEXT + k;
        const c = contrib.has(j) ? contrib.get(j) : 0;
        if (!x.has(j) || c <= 0.02) return;
        const [label, why] = flagMeta(name);
        const ev = evidence[name] || [];
        const uniq = [];
        for (const e of ev) if (uniq.indexOf(e[2]) === -1) uniq.push(e[2]);
        flags.push({ flag: name, label, why, contribution: pyRound(c, 4), evidence: uniq.slice(0, 5) });
        for (const [s, e, frag] of ev.slice(0, 8)) if (s >= 0) highlights.push({ start: s, end: e, text: frag, flag: name });
      });
      const ph = new Set(INF.placeholders);
      const words = [];
      for (const [w, c] of wordContrib(contrib, clean || "")) {
        if (c > 0.02 && !w.split(" ").some(p => ph.has(p)) && w.split(" ").some(p => p.length >= 3 && !EVIDENCE_STOP.has(p)))
          words.push([pyRound(c, 8), w]);
      }
      words.sort((a, b) => (b[0] - a[0]) || (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
      const top = words.slice(0, 8);
      if (top.length) {
        const lower = foldText(text).toLowerCase();
        const shown = [], spans = [];
        for (const [, w] of top) {
          const re = new RegExp("\\b" + w.split(" ").map(escapeRe).join("[\\W_]+") + "\\b", "gi");
          const ms = finditer(re, lower).slice(0, 3);
          shown.push(ms.length ? text.slice(ms[0].index, ms[0].index + ms[0][0].length) : w);
          ms.forEach(m => spans.push({ start: m.index, end: m.index + m[0].length,
            text: text.slice(m.index, m.index + m[0].length), flag: "suspicious_wording" }));
        }
        flags.push({ flag: "suspicious_wording", label: "Wording common in scams",
          why: "These words and phrases show up far more often in scam messages.",
          contribution: pyRound(top.reduce((a, t) => a + t[0], 0), 4), evidence: shown });
        for (const h of spans) highlights.push(h);
      }
      severities(flags);
      highlights.sort((a, b) => (a.start - b.start) || ((b.end - b.start) - (a.end - a.start)));
      const merged = [];
      for (const h of highlights) { if (merged.length && h.start < merged[merged.length - 1].end) continue; merged.push(h); }
      return { flags, highlights: merged };
    }

    function plainEnglish(lvl, risk, flags, urls) {
      const pct = pyRound(risk * 100, 0);
      if (lvl === "low") {
        const head = "This looks safe (risk score " + pct + "/100).";
        const minor = flags.filter(f => f.flag !== "suspicious_wording" && f.severity === "High");
        return head + (!minor.length ? " We didn't find strong warning signs." : " One thing to keep in mind: " + minor[0].label.toLowerCase() + ".");
      }
      const head = (lvl === "high" ? "This looks like a scam" : "This message is suspicious") + " (risk score " + pct + "/100).";
      const content = flags.filter(f => f.flag.indexOf("sender_") !== 0);
      const ordered = content.filter(f => f.flag !== "suspicious_wording").concat(content.filter(f => f.flag === "suspicious_wording"));
      const parts = [];
      for (const f of ordered.slice(0, 3)) {
        const ev = f.evidence || [];
        const q = (ev.length && f.flag !== "n_urls" && f.flag !== "url") ? ' ("' + ev[0] + '")' : "";
        parts.push(f.label.toLowerCase() + q);
      }
      const bad = urls.filter(u => u.risky);
      if (bad.length && !flags.some(f => f.flag === "url")) parts.push("its link goes to " + (bad[0].domain || bad[0].url) + ", which isn't a trusted address");
      const snd = flags.filter(f => f.flag.indexOf("sender_") === 0);
      if (snd.length) parts.push("also, " + snd[0].label.toLowerCase());
      return head + (parts.length ? " Warning signs: " + parts.join("; ") + "." : "");
    }
    function action(lvl, flags) {
      if (lvl === "low") return INF.safe_action;
      if (flags.some(f => f.flag === "sender_trusted_risky_request")) return INF.actions.sender_trusted_risky_request;
      for (const f of flags) if (INF.actions[f.flag]) return INF.actions[f.flag];
      return INF.default_action;
    }
    function isBareUrl(s) {
      if (!s || pyStrip(s).split(/\s+/).length !== 1 || EMAIL_FULL.test(s)) return false;
      return URL_FULL.test(s) || BARE2.test(s);
    }

    function analyzeMessage(content, sender, hint) {
      const norm = normaliseRaw(content);
      const clean = cleanForTfidf(blankFooters(norm));
      const mf = messageFeatures(norm);
      const vec = vectorise(clean, mf.feats);
      let z = MM.intercept;
      for (const [j, v] of vec.x) z += MM.coef[j] * v;
      const pMsg = sigmoid(z);
      const contrib = new Map();
      for (const [j, v] of vec.x) contrib.set(j, MM.coef[j] * (v - MM.mean[j]));
      let { flags, highlights } = buildFlags(contrib, vec.x, mf.text, mf.evidence, clean);
      const seen = new Set(), urlReports = [];
      for (const s of mf.structs) {
        if (seen.has(s.url) || urlReports.length >= INF.max_urls) continue;
        seen.add(s.url); urlReports.push(scoreUrl(s.url));
      }
      const pUrl = urlReports.reduce((a, r) => Math.max(a, r.risk_score), 0);
      let risk = !urlReports.length ? pMsg : Math.max(pMsg, 0.5 * pMsg + 0.5 * pUrl);
      const fusedRisk = risk;
      const rulesApplied = [];
      // ---- 1. content score (text model + links); dangerous link structure is content
      if (mf.structs.some(s => s.ip_host || s.lookalike || s.punycode || s.throwaway_login)) {
        if (INF.struct_floor > risk) rulesApplied.push({ rule: "Dangerous link structure", floor: INF.struct_floor });
        risk = Math.max(risk, INF.struct_floor);
      }
      if ((INF.request_floor_flags || []).some(n => (mf.feats[n] || 0) > 0)) {
        if (INF.request_floor > risk) rulesApplied.push({ rule: "Asks for secrets, codes or gift cards", floor: INF.request_floor });
        risk = Math.max(risk, INF.request_floor);
      }
      const contentRisk = risk;
      // ---- 2. From line: a bounded nudge that can never outweigh the content
      const good = [], senderFlags = [];
      const prof = senderProfile(sender);
      const hits = prof ? prof.hits : [];
      const isOfficial = d => C.trusted_campus_domains.indexOf(d) !== -1 || brandKeys.indexOf(d) !== -1;
      const allLinksOfficial = urlReports.every(r => isOfficial(r.parts.registered_domain));
      if (urlReports.length && allLinksOfficial) good.push("All links go to official websites");
      let effect = "none", rate = 0, riskyAsks = [];
      if (hits.length) {
        effect = "raise"; rate = Math.max(...hits.map(h => INF.sender_pull[h[0]]));
        risk = risk + rate * (1 - risk);
        for (const [name, addr, detail] of hits) {
          const [label, why] = flagMeta(name);
          const ev = [addr].concat(name === "sender_lookalike" ? ["imitates " + detail] : []);
          senderFlags.push({ flag: name, label, why, contribution: null, severity: name === "sender_lookalike" ? "High" : "Medium", evidence: ev });
        }
      } else if (prof && prof.official) {
        good.unshift("Sent from an official domain (" + prof.domain + ")");
        riskyAsks = INF.risky_request_flags.filter(n => (mf.feats[n] || 0) > 0);
        if (riskyAsks.length) {
          effect = "no_discount";
          const [label, why] = flagMeta("sender_trusted_risky_request");
          const ev = [prof.domain].concat([].concat(...riskyAsks.map(n => (mf.evidence[n] || []).map(e => e[2]))).slice(0, 2));
          senderFlags.push({ flag: "sender_trusted_risky_request", label, why, contribution: null, severity: "High", evidence: ev });
        } else if (prof.gov) {
          effect = "gov";                         // handled by the brand step below
        } else if (brandOfDomain(prof.domain)) {
          effect = "brand";                       // handled by the brand step below
        } else if (allLinksOfficial) {
          effect = "lower"; rate = INF.trusted_sender_discount;
          risk = risk * (1 - INF.trusted_sender_discount);
        } else effect = "official_links_elsewhere";
      }
      const senderCheck = buildSenderCheck(prof, effect, rate, contentRisk, risk, riskyAsks.length > 0);
      if (effect === "raise" || effect === "lower") rulesApplied.push({ rule: effect === "raise" ? "Sender adjustment (suspicious sender)" : "Sender adjustment (official sender)", from: contentRisk, to: risk });
      // ---- 3. what kind of email it is (v2.4): a bounded nudge, never a loophole
      let category = null;
      if (CAT) {
        const cat = classifyCategory(mf.text, prof, urlReports.map(r => r.parts.registered_domain), hint);
        // ---- 3a. brand registry (v2.5): proof of sender, not looks
        const brand = prof ? brandOfDomain(prof.domain) : "";
        const claimed = prof ? brandClaimed(prof.display_name) : "";
        let brandEffect = "none";
        const beforeBrand = risk;
        if (brand && effect === "brand") {
          const riskyBrand = BR.risky_flags.some(n => (mf.feats[n] || 0) > 0) || cat.callback;
          const linksOk = urlReports.some(r => brandOfDomain(r.parts.registered_domain) === brand) &&
            urlReports.every(r => linkBelongs(r.parts.registered_domain, brand) ||
              ((BR.open_link_types || []).indexOf((BR.types || {})[brand]) !== -1 && !r.risky));
          if (linksOk && !riskyBrand) {
            brandEffect = "lower";
            risk = risk * (1 - BR.discount);
            good.unshift("Sent from " + BR.names[brand] + "'s real domain, and every link goes back to " + BR.names[brand]);
          } else brandEffect = !linksOk ? "links_elsewhere" : "risky_request";
        } else if (effect === "gov" && !claimed) {     // a .mil address calling itself "USAA" is not trusted
          const bodyFreemail = finditer(P.email, mf.text).some(m => C.free_mail.indexOf(splitRegistered(m[0].split("@").pop())) !== -1);
          const riskyGov = BR.risky_flags.some(n => (mf.feats[n] || 0) > 0) || cat.callback || bodyFreemail;
          const own = prof.domain;
          const linksOk = urlReports.some(r => govDomain(r.parts.registered_domain)) &&
            urlReports.every(r => govDomain(r.parts.registered_domain) || r.parts.registered_domain === own ||
              !r.parts.registered_domain || BR.sending_services.indexOf(r.parts.registered_domain) !== -1);
          if (linksOk && !riskyGov) {
            brandEffect = "lower";
            risk = risk * (1 - BR.discount);
            good.unshift("Sent from a U.S. government domain (" + own + "), and every link goes to a government site");
          } else brandEffect = !linksOk ? "links_elsewhere" : "risky_request";
        } else if (claimed && prof && prof.domain && !hits.length && brandOfDomain(prof.domain) !== claimed &&
                   C.trusted_campus_domains.indexOf(prof.domain) === -1) {
          brandEffect = "pretend";
          risk = risk + BR.pull * (1 - risk);
          const why = flagMeta("brand_pretend")[1];
          senderFlags.push({ flag: "brand_pretend", label: "Pretends to be " + BR.names[claimed], why, contribution: null, severity: "High",
            evidence: [prof.address, "not a " + BR.names[claimed] + " domain"] });
        }
        if (brandEffect === "lower" || brandEffect === "pretend") rulesApplied.push({ rule: brandEffect === "lower" ? "Brand's real domain" : "Pretends to be a brand", from: beforeBrand, to: risk });
        const danger = CAT.danger_flags.some(n => (mf.feats[n] || 0) > 0) || hits.length > 0 || cat.callback ||
          mf.structs.some(s => s.ip_host || s.lookalike || s.punycode || s.throwaway_login);
        let catEffect = "none", catRate = 0;
        const before = risk;
        for (const [name, on] of [["category_fake_social", cat.fake_social], ["category_notice_personal_mailbox", cat.notice_personal]]) {
          if (on && CAT.pull[name] > catRate) { catEffect = "raise"; catRate = CAT.pull[name]; }
        }
        if (catEffect === "raise") {
          risk = risk + catRate * (1 - risk);
          for (const name of ["category_fake_social", "category_notice_personal_mailbox"]) {
            if (cat[name === "category_fake_social" ? "fake_social" : "notice_personal"]) {
              const [label, why] = flagMeta(name);
              const ev = prof && prof.address ? [prof.address] : [];
              if (name === "category_fake_social") ev.push("claims to be " + cat.fake_social_platform.charAt(0).toUpperCase() + cat.fake_social_platform.slice(1));
              senderFlags.push({ flag: name, label, why, contribution: null, severity: name === "category_fake_social" ? "High" : "Medium", evidence: ev });
            }
          }
        } else if (["promotions", "updates", "forums", "social"].indexOf(cat.category) !== -1 && cat.consistent && !danger && effect !== "lower" && brandEffect === "none") {
          catEffect = "lower"; catRate = CAT.discount;
          risk = risk * (1 - CAT.discount);
          good.unshift(cat.label + " email whose links all go back to the sender");
        }
        if (catEffect !== "none") rulesApplied.push({ rule: "Email type: " + cat.label, from: before, to: risk });
        // ---- 3b. scam-awareness notice (v2.6)
        let awareEffect = "none";
        if (AW) {
          const ft = foldText(mf.text);
          const own = (prof && prof.domain) || "";
          const linksHome = urlReports.every(r => { const d = r.parts.registered_domain;
            return C.trusted_campus_domains.indexOf(d) !== -1 || brandKeys.indexOf(d) !== -1 || !!brandOfDomain(d) || (own !== "" && d === own); });
          if (awarenessZones(ft).length >= AW.min_passages && !asksReader(ft) && linksHome && !danger &&
              effect !== "raise" && catEffect !== "lower" && brandEffect !== "lower") {
            awareEffect = "lower";
            const b4 = risk;
            risk = risk * (1 - AW.discount);
            good.unshift("Reads as a scam-awareness notice: it describes warning signs and asks you for nothing");
            rulesApplied.push({ rule: "Scam-awareness notice", from: b4, to: risk });
          }
        }
        category = { id: cat.category, label: cat.label, signals: cat.signals, effect: catEffect, rate: catRate, consistent: cat.consistent,
          brand: brand || claimed || (effect === "gov" ? "government" : ""), brand_effect: brandEffect, awareness: awareEffect };
      }
      const lvl = level(risk);
      if (lvl === "low") {   // v2.3: the general wording flag only explains a warning
        flags = flags.filter(f => f.flag !== "suspicious_wording");
        highlights = highlights.filter(h => h.flag !== "suspicious_wording");
        severities(flags);
      }
      for (const f of senderFlags) flags.push(f);
      // ---- trace (for the "how it works" animation)
      const termContrib = [];
      for (const [j, c] of contrib) if (j < MM.n_words) termContrib.push({ term: MM.terms[j], tfidf: vec.x.get(j), contribution: c });
      termContrib.sort((a, b) => b.contribution - a.contribution);
      const engContrib = ENG.map((name, k) => ({ name, label: flagMeta(name)[0], value: mf.feats[name],
        contribution: contrib.has(N_TEXT + k) ? contrib.get(N_TEXT + k) : 0 })).filter(e => e.value !== 0);
      const trace = {
        raw: content, normalised: norm, cleaned: clean, tokens: vec.toks, n_tokens: vec.toks.length,
        n_grams: vec.grams.length, vocab_hits: vec.counts.size, vocab_size: MM.n_words,
        flag_hits: FLAG_NAMES.map(n => ({ name: n, label: flagMeta(n)[0], count: mf.evidence[n].length,
          examples: mf.evidence[n].slice(0, 3).map(e => e[2]) })),
        term_contrib: termContrib, eng_contrib: engContrib, intercept: MM.intercept, z, p_msg: pMsg,
        url_reports: urlReports, p_url: urlReports.length ? pUrl : null, fused: fusedRisk, content: contentRisk, rules: rulesApplied, sender_check: senderCheck,
        final: risk, threshold: MM.threshold, high_threshold: MM.high_threshold,
      };
      return {
        input_type: "message", verdict: INF.verdicts[lvl], risk_level: lvl, risk_score: pyRound(risk, 4), content_score: pyRound(contentRisk, 4),
        message_model_score: pyRound(pMsg, 4), url_model_score: urlReports.length ? pyRound(pUrl, 4) : null,
        red_flags: flags, highlights, analyzed_text: mf.text, urls: urlReports.map(stripPriv),
        good_signs: good.concat(normalWords(contrib)), sender_check: senderCheck, category,
        explanation: plainEnglish(lvl, risk, flags, urlReports), recommended_action: action(lvl, flags), trace,
      };
    }
    // ---- v2.4 email categories (mirrors campusguard/category.py)
    const CAT = M.category || null;
    const CUE = {};
    if (CAT) for (const k in CAT.cues) CUE[k] = rx1(CAT.cues[k], "im");
    function sameOrg(linkDom, senderDom) {
      if (!linkDom || !senderDom) return false;
      if (linkDom === senderDom || CAT.mailing_services.indexOf(linkDom) !== -1) return true;
      const a = linkDom.split(".")[0], b = senderDom.split(".")[0];
      return a.length >= 4 && b.length >= 4 && (b.indexOf(a) !== -1 || a.indexOf(b) !== -1);
    }
    function classifyCategory(text, prof, linkDomains, hint) {
      const t = foldText(text || "");
      const hits = {};
      for (const k in CUE) hits[k] = CUE[k].test(t);
      const dom = (prof && prof.domain) || "";
      const signals = [];
      const platform = Object.keys(CAT.social_platforms).find(p => CAT.social_platforms[p].indexOf(dom) !== -1) || "";
      let cat;
      if (platform) { cat = "social"; signals.push("sent by " + dom); }
      else if (hits.social && !hits.bulk_footer && !hits.promo) { cat = "social"; signals.push("notification wording"); }
      else if (hits.forum && !hits.promo) { cat = "forums"; signals.push("mailing-list or reply thread"); }
      else if (hits.promo && !hits.update) { cat = "promotions"; signals.push("sale or offer wording"); }
      else if (hits.bulk_footer && hits.promo) { cat = "promotions"; signals.push("sale wording with an unsubscribe footer"); }
      // v2.5: a mailing-list footer without sale wording is a newsletter or service notice (Gmail's Updates)
      else if (hits.bulk_footer && !hits.update) { cat = "updates"; signals.push("newsletter or service notice with an unsubscribe footer"); }
      else if (hits.update || hits.notice) { cat = "updates"; signals.push("receipt, delivery or account-notice wording"); }
      else if (prof && prof.official) { cat = "school_work"; signals.push("official domain (" + dom + ")"); }
      else cat = "personal";
      if (hint && CAT.labels[hint] && hint !== cat && (cat === "personal" || cat === "school_work")) { cat = hint; signals.push("the mailbox's own category"); }
      const hasSender = !!dom && !(prof && prof.freemail);
      const linksFit = linkDomains.every(d => sameOrg(d, dom) || (platform && CAT.social_platforms[platform].indexOf(d) !== -1));
      const org = dom.split(".")[0];
      const dispFold = foldText((prof && prof.display_name) || "").toLowerCase();
      const name = dispFold.replace(/[^a-z0-9]/g, "");
      const body = t.toLowerCase().replace(/[^a-z0-9]/g, "");
      const inText = new RegExp("\\b" + escapeRe(org) + "\\b").test(t.toLowerCase()) || (org.length >= 6 && body.indexOf(org) !== -1);
      const identity = !!org && org.length >= 3 && (inText || (name.length >= 4 && (org.indexOf(name) !== -1 || name.indexOf(org) !== -1)) ||
        (dispFold.match(/[a-z0-9]+/g) || []).some(w => w.length >= 4 && org.indexOf(w) !== -1));
      const consistent = hasSender && linksFit && identity;
      const named = Object.keys(CAT.social_platforms).filter(p => new RegExp("\\b" + p + "\\b", "i").test(t));
      const fakeSocial = !!(hits.social && named.length && dom && !platform && !named.some(p => CAT.social_platforms[p].indexOf(dom) !== -1));
      const noticePersonal = !!(hits.notice && prof && prof.freemail);
      const callback = !!(hits.callback && hits.charge);
      return { category: cat, label: CAT.labels[cat], signals, consistent: !!consistent, fake_social: fakeSocial,
        fake_social_platform: fakeSocial ? named[0] : "", notice_personal: noticePersonal, callback };
    }
    function senderDomain(sender) {
      if (!sender) return "";
      const m = EMAIL_ONE.exec(sender);
      if (!m) return "";
      const [, sld, suffix] = splitHost(m[0].toLowerCase().split("@").pop());
      return suffix ? sld + "." + suffix : sld;
    }
    function normalWords(contrib) {
      const ph = new Set(INF.placeholders);
      const neg = [];
      for (const [j, c] of contrib) {
        if (j < MM.n_words && c < -0.05) { const w = MM.terms[j]; if (!w.split(" ").some(p => ph.has(p)) && w.split(" ").some(p => p.length >= 3 && !EVIDENCE_STOP.has(p))) neg.push([c, w]); }
      }
      neg.sort((a, b) => (a[0] - b[0]) || (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
      if (!neg.length) return [];
      return ["Reads like normal conversation: " + neg.slice(0, 4).map(t => '"' + t[1] + '"').join(", ")];
    }
    function stripPriv(r) { const o = Object.assign({}, r); delete o._struct; delete o._contrib; return o; }

    function analyzeUrlOnly(url) {
      const r = scoreUrl(url);
      const lvl = r.risk_score >= 0.8 ? "high" : r.risky ? "medium" : "low";
      const flags = r.reasons.filter(x => x !== "Official campus domain" && x !== "Known trusted domain")
        .map((x, i) => ({ flag: "url", label: x, why: "", severity: i === 0 ? "High" : "Medium", contribution: null, evidence: [url] }));
      return {
        input_type: "url", verdict: INF.verdicts[lvl], risk_level: lvl, risk_score: r.risk_score,
        message_model_score: null, url_model_score: r.risk_score, red_flags: flags,
        highlights: lvl !== "low" ? [{ start: 0, end: url.length, text: url, flag: "url" }] : [],
        analyzed_text: url, urls: [stripPriv(r)],
        good_signs: r.reasons.filter(x => x === "Official campus domain" || x === "Known trusted domain"),
        explanation: plainEnglish(lvl, r.risk_score, flags, [r]),
        recommended_action: lvl !== "low" ? INF.default_action : "Looks OK, but only enter passwords on sites you typed in yourself.",
        trace: { url_only: true, raw: url, url_report: r, final: r.risk_score, threshold: UM.threshold },
      };
    }

    function analyze(content, sender, opts) {
      const t0 = (typeof performance !== "undefined" ? performance.now() : Date.now());
      content = pyStrip(content || "");
      sender = pyStrip(sender || "") || null;
      let out;
      if (!content) out = { input_type: "empty", verdict: "Nothing to check", risk_level: "low", risk_score: 0, red_flags: [],
        highlights: [], urls: [], analyzed_text: "", good_signs: [], explanation: "Paste a message or a link to check it.", recommended_action: "" };
      else if (isBareUrl(content)) out = analyzeUrlOnly(content);
      else out = analyzeMessage(content, sender, (opts && opts.category_hint) || null);
      out.model_version = M.version;
      out.latency_ms = pyRound((typeof performance !== "undefined" ? performance.now() : Date.now()) - t0, 1);
      return out;
    }

    function llmPrompt(result) {
      const flags = result.red_flags.slice(0, 6).map(f => "- " + f.label + ": " + (f.evidence || []).join(", ")).join("\n");
      return "You explain phishing warnings to college students in plain, friendly English. Max 70 words, no jargon, no markdown.\n" +
        "Verdict: " + result.verdict + " (risk score " + pyRound(result.risk_score * 100, 0) + "/100).\n" +
        "Red flags found by the detector:\n" + (flags || "- none") + "\n" +
        "Explain why these signs matter and what the student should do next. Do not invent red flags that are not listed and do not change the verdict.";
    }

    return { analyze, llmPrompt, version: M.version, _internals: { normaliseRaw, cleanForTfidf, urlStruct, splitHost, messageFeatures, senderRules } };
  }

  const api = { create };
  root.CampusGuardEngine = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof self !== "undefined" ? self : globalThis);
