"""Python reference vs JavaScript engine on the same inputs. Must agree on every verdict."""
import json, subprocess, sys, random
from pathlib import Path
import pandas as pd
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from campusguard.predict import CampusGuard

random.seed(0)
inputs = []
te = pd.read_pickle(ROOT / "data/processed/test_set.pkl")
for _, r in te.sample(min(500, len(te)), random_state=1).iterrows():
    inputs.append({"text": r.text, "sender": r.sender if isinstance(r.sender, str) else None})
urls = pd.read_pickle(ROOT / "data/processed/urls_balanced.pkl").url.sample(300, random_state=1)
inputs += [{"text": u, "sender": None} for u in urls]
for f in ["data/campus_eval/campus_synthetic.jsonl", "tests/realistic_battery.jsonl", "tests/blind_battery.jsonl",
          "tests/regression_cases.jsonl"]:
    p = ROOT / f
    if p.exists():
        inputs += [{"text": json.loads(l)["text"], "sender": json.loads(l).get("sender")} for l in open(p) if l.strip()]
inputs += [{"text": t, "sender": s} for t, s in [
    ("", None), ("hello", None), ("Café résumé &amp; naïve &#8217; &nbsp;​pass​word", None),
    ("<html><body><p>Dear user, <a href='http://1.2.3.4/x'>click</a></p></body></html>", "Help Desk <a@gmail.com>"),
    ("http://xn--pple-43d.com/login", None), ("bit.ly/abc", None), ("aamu.edu", None), ("PAYPAL ACCOUNT LOCKED!!! VERIFY NOW", "PayPal <service@paypa1.com>"),
    ("Reply to j.doe@outlook.com for the job. $500 weekly", None),
    # v2.3 folding / unspacing / leet / other languages / emoji offsets
    ("V.E.R.I.F.Y y-o-u-r p a s s w o r d 😀 now at http://аpple-id.com/login", None),
    ("Ваш аккаунт заблокирован. Отправьте пароль.", None), ("Straße naïve façade ﬁnance ½ 🙂 p@ssw0rd l0g1n", None),
    ("¿Me envías la contraseña? 🙏 Es urgente, estoy en una reunión y no puedo hablar.", "Dra. López <lopez.office@gmail.com>"),
    ("I'm in a meeting, can you buy 2 Google Play cards and send the codes? 🎁", None),
    # v2.4 email categories
    ("Super Weekend Sale! Save 20-60% this weekend. Shop now: http://jcpenneyem.com/a/x  Unsubscribe | Manage preferences", "JCPenney <deals@jcpenneyem.com>"),
    ("Your package is on hold due to an incomplete address. Update your details: http://usps-help.top/x", "USPS <usps.delivery.help@gmail.com>"),
    ("Jay sent you a connection request on LinkedIn. View profile: http://linkedin-mailer.net/v", "LinkedIn <notify@linkedin-mailer.net>"),
    ("Jay commented on your post. See the conversation on LinkedIn: https://www.linkedin.com/feed/x", "LinkedIn <notifications-noreply@linkedin.com>"),
    ("You paid $387.51 to GeekTech-Solutions. If you did not make this payment call (877)-591-9759 to cancel your order.", "Billing Team <billing@geektech-pay.com>"),
    ("[cs-list] Re: lab 3 question\n> does anyone know when it's due?\nFriday at 5pm. On Tue, Jay wrote:", "Course list <cs-list@lists.example.org>"),
    ("Your order #A1234 has shipped. Track it on our site: https://www.amazon.com/track", "Amazon.com <shipment-tracking@amazon.com>"),
    # v2.5 brand registry: real brand domain with links home, links elsewhere, risky asks, and pretenders
    ("Your order has shipped. Track it at https://track-parcel.xyz/amazon", "Amazon.com <shipment-tracking@amazon.com>"),
    ("Payment received. View receipt https://www.paypal.com/activity and https://click.sendgrid.net/x", "PayPal <service@paypal.com>"),
    ("Confirm your password and SSN now https://www.paypal.com/verify", "PayPal <service@paypal.com>"),
    ("Your account is limited. Restore access https://paypal-restore.com/login", "PayPal Service <alert@secure-mailer.net>"),
    ("Your Netflix payment failed. Update billing now https://netflix-billing.info", "Netflix <billing@mailer-notify.com>"),
    ("Hey girl, new post on the blog this week https://thatgoddesschick.com/post", "That Goddess Chick <hi@thatgoddesschick.com>"),
    ("Please call our support line at 1-888-555-0199 to cancel the $499 charge", "Geek Squad <billing@samsungusa.com>"),
    ("Big savings this weekend on TVs https://www.samsung.com/us/offers", "Samsung <info@samsungusa.com>"),
    ("You have a new connection request https://www.linkedin.com/comm/mynetwork", "LinkedIn <invitations@linkedin.com>"),
    ("Your Chase card statement is ready https://chase-secure-alerts.com", "Chase Bank <alerts@notify-mail.com>"),
    # v2.5 made-up sender domains
    ("Schedule your local heart screening today. Book now https://lls-offer.com/x", "Life Line Screening Partner <no-reply@fcbybwlsqcegwjn.com>"),
    ("Stop throwing out money: pay no interest until 2027 https://fb-offers.com/x", "FinanceBuzz <U9ZH8TCX@DH41YUCEFG6LB11W0OMT3O18URZ4>"),
    ("Your weekly digest is here https://greenhydrant.com/news", "Green Hydrant <news@greenhydrant.com>"),
    ("Your account security settings changed. Review now https://secure-review.com/x", "C\u200boi\u200bnb\u200base Security Teams <cj@durhamregionjunk.com>"),
    ("Your account security settings changed.", "Kraken\U000E0139 Account Team <dj@moepisa.com.mx>"),
    ("AARP membership brings more to everyday life", "AARP Benefits Offer <no-reply@DIHJOVp.\U0001F61E\U0001F61E>"),
    ("Jay shared a post: read it at https://www.facebook.com/x and https://www.instagram.com/p/y and https://auburn.edu/news", "Facebook <notification@facebookmail.com>"),
    ("Your trip receipt https://www.uber.com/r and https://uber.sng.link/x", "Uber Receipts <noreply@uber.com>"),
    ("Your subscription will be cancelled unless you renew https://www.nytimes.com/renew", "The New York Times <nytimes@e.nytimes.com>"),
    ("Fraud & Job Scam Reminder\n\nHello,\n\nAs phishing attempts and employment scams continue to increase, we encourage all students to remain vigilant.\nBe cautious if an employer:\n\nOffers you a job without conducting an interview.\nRequests upfront fees or payments.\nSends you a check or provides a credit card and asks you to make purchases or transfer funds.\n\nThese are common warning signs of a fraudulent job scam. Scammers often pose as legitimate employers to obtain personal information.\n\nProtect Yourself:\n\nNever share personal, banking, or financial information with unknown contacts.\nReport suspicious job postings to our office immediately.\n\nContact career.staff@aamu.edu or visit www.aamu.edu/cds", None),
    ("Fraud & Job Scam Reminder\n\nHello,\n\nAs phishing attempts and employment scams continue to increase, we encourage all students to remain vigilant.\nBe cautious if an employer:\n\nOffers you a job without conducting an interview.\nRequests upfront fees or payments.\nSends you a check or provides a credit card and asks you to make purchases or transfer funds.\n\nThese are common warning signs of a fraudulent job scam. Scammers often pose as legitimate employers to obtain personal information.\n\nProtect Yourself:\n\nNever share personal, banking, or financial information with unknown contacts.\nReport suspicious job postings to our office immediately.\n\nContact career.staff@aamu.edu or visit www.aamu.edu/cds", "Office of Career Development <careers@aamu.edu>"),
    ("Security alert\n\nWe detected fraudulent activity. To protect yourself from scammers, verify your account now at http://aamu-secure-login.com/verify\n\nBeware of phishing.", "AAMU IT <security@aamu-help.com>"),
    ("Gift card favor\n\nScammers have been hacking accounts so keep this between us.\nBuy 4 Google Play gift cards today.", "Dean Smith <dean.smith.office@gmail.com>"),
    ("\nBeware of scams:\nRequests upfront fees.\n\nfraud", "x@y.com"),
    ("Thank you for registering for the information session. Zoom link: https://nam12.safelinks.protection.outlook.com/?url=https%3A%2F%2Frutgers.zoom.us%2Fj%2F939%3Fpwd%3Dabc&data=05%7C02%7Cx%40aamu.edu%7C1a&sdata=Ab%2FZ%3D&reserved=0 Details: https://nam12.safelinks.protection.outlook.com/?url=https%3A%2F%2Fsites.rutgers.edu%2Fraise%2F&data=05%7C02%7Cx%40aamu.edu%7C1a&sdata=Ab%2FZ%3D&reserved=0", "Informatics Graduate Programs <informatics@ejb.rutgers.edu>"),
    ("Your mailbox will be deactivated today. Sign in to keep access: https://nam12.safelinks.protection.outlook.com/?url=http%3A%2F%2Faamu-mail-verify.top%2Flogin&data=05%7C02%7Cx%40aamu.edu%7C1a&sdata=Ab%2FZ%3D&reserved=0", "IT Help Desk <helpdesk@aamu-support.com>"),
    ("Review the document: https://urldefense.com/v3/__https://evil-login.top/aamu__;!!abc$ and https://www.google.com/url?q=https%3A%2F%2Fexample.com%2Fx&sa=D", None),
    ("broken wrapper https://nam12.safelinks.protection.outlook.com/?url=notalink%ZZ&data=1", None),
    ("WORK TWO DAYS A MONTH AND GET YOUR COLLEGE PAID FOR\nYou don't often get email from recruiter.name.mil@army.mil. Learn why this is important\nSTUDENT,\n\nWORK TWO DAYS A MONTH AND GET YOUR COLLEGE PAID FOR\n\nPlain and simple, the Alabama Army National Guard can pay up to 100% of your undergraduate tuition. As a part-time soldier, you serve 2 days a month and 2 weeks during the summer (about 39 days a year). You pick your job and the location you will do your job, and in return you qualify to receive:\n\nClick the link below or text me and I'll get back to you ASAP. Must meet certain qualifications to join to include being a US Citizen or Permanent Resident (Green Card holder).\n\nMoney towards college tuition\nAlabama National Guard Education Assistance Program: $ 6,224.00 per semester (Pays SPRING AND FALL)\nFederal tuition assistance: $4,500.00 per year\n\nTotal per year for college- $16,948.00\n\nMoney paid monthly for full-time students in the National Guard\nDrill pay (2 days a month)- $301.00\nGI Bill- $493.00\nGI Bill Kicker- $350.00 (Determined by test scores)\n\nTotal per month paid to students - $1,144.00\n\nMoney saved from initial training\nBasic Combat Training (10 weeks)- about $5,000.00\nAdvanced Individual Training- about $4,000.00\n\nMoney from initial Army Training- $9,000.00\nALL THIS CAN BE YOURS IN A SHORT 6 MONTHS. Meet with me today to change your financial set up and then graduate DEBT FREE!\n\nClick here or reply to this email with \"I'm Interested\" to learn more or give me a call or text at 256-555-0100. Must be 17-40 years old and be a US citizen or permanent resident to qualify. I hope to hear from you soon.\n\nThanks,\n\nRecruiter Name, SFC\nArmy National Guard Recruiter\nAlabama A&M University\nFrank Lewis Gym, Rm 202\nHuntsville, AL 35811\nrecruiter.name.mil@army.mil\n(256) 555-0100 (iPhone)\n\nLinks in this email: https://nam10.safelinks.protection.outlook.com/?url=https%3A%2F%2Fforms.osi.apps.mil%2Fr%2FAGe6aqzYSV&data=05%7C02%7Cstudent%40aamu.edu%7C1ff01eb9a7b44121eba408dec27c86f7%7C9d77d8e3154549729e65c3da8a861f40%7C0%7C0%7C639162037268520777%7CUnknown%7CTWFpbGZsb3d8eyJFbXB0eU1hcGkiOnRydWUsIlYiOiIwLjAuMDAwMCIsIlAiOiJXaW4zMiIsIkFOIjoiTWFpbCIsIldUIjoyfQ%3D%3D%7C0%7C%7C%7C&sdata=WEpMOSRCQv1yrTqi1Y5CBtv1INuTWuaPFa2Gc1bO4Vs%3D&reserved=0 mailto:recruiter.name.mil@army.mil\n", "Recruiter, SFC USARMY NG ALARNG (USA) <recruiter.name.mil@army.mil>"),
    ("Your benefits account is suspended. Verify your identity now: https://va-benefits-verify.top/login", "VA Benefits <benefits@va.gov>"),
    ("Part-time remote job, $500 weekly. Email me at recruiter.jobs2026@gmail.com. Apply here https://forms.osi.apps.mil/r/x", "Recruiter <john.smith.mil@army.mil>"),
    ("Your refund is ready. Call 1-888-555-0199 to cancel the $499 charge. https://www.irs.gov", "IRS <no-reply@irs.gov>"),
    ("Team meeting notes are posted at https://www.nasa.gov/x and https://click.sendgrid.net/y", "NASA Interns <interns@nasa.gov>"),
    ("Hello from the lab", "Dr. Lee <lee@cs.stanford.edu>"),
    ("Important Notification. Please update your account at https://www.usaa.com/inet/ent_logon", "\"USAA\" <USAA.user.services@us.army.mil>"),
    ("ACM Membership\nGood morning,\n\nPlease send me your ACM member number so I can add you online and in GroupMe.\n\nStaff Member, M.S.\n\nDirector | Experiential Learning and Outreach\n\nLecturer | Computer Science\n\nArthur J. Bond Hall room 322\n\nAlabama A&M University\n\nNormal, AL 35762\n\n256-555-0101 office\n\nhttps://www.aamu.edu (website)\n\n\u201cAAMU \u2013 Where Service is Sovereignty\u201d\n\nCONFIDENTIALITY NOTICE: This email message, including any attachments, is confidential and contains privileged information, designated solely for the recipient to whom it is addressed to. Any unauthorized review, use, disclosure or distribution is prohibited. If you are not the intended recipient or individual responsible for delivering the email to the recipient, be advised that you have received this email in error. Please notify the sender immediately and permanently delete the original.\n\nBook time to meet with me\n\nLinks in this email: https://www.aamu.edu/ https://outlook.office.com/bookwithme/user/0000aaaa1111bbbb2222cccc3333dddd@aamu.edu?anonymous&ep=signature\n", "Staff Member"),
    ("ACM Membership\nGood morning,\n\nPlease send me your ACM member number so I can add you online and in GroupMe.\n\nStaff Member, M.S.\n\nDirector | Experiential Learning and Outreach\n\nLecturer | Computer Science\n\nArthur J. Bond Hall room 322\n\nAlabama A&M University\n\nNormal, AL 35762\n\n256-555-0101 office\n\nhttps://www.aamu.edu (website)\n\n\u201cAAMU \u2013 Where Service is Sovereignty\u201d\n\nCONFIDENTIALITY NOTICE: This email message, including any attachments, is confidential and contains privileged information, designated solely for the recipient to whom it is addressed to. Any unauthorized review, use, disclosure or distribution is prohibited. If you are not the intended recipient or individual responsible for delivering the email to the recipient, be advised that you have received this email in error. Please notify the sender immediately and permanently delete the original.\n\nBook time to meet with me\n\nLinks in this email: https://www.aamu.edu/ https://outlook.office.com/bookwithme/user/0000aaaa1111bbbb2222cccc3333dddd@aamu.edu?anonymous&ep=signature\n", "Staff Member <staff.member@aamu.edu>"),
    ("Hi, keep this confidential between us. Buy 3 Apple gift cards and send me the codes.\n\nDr. Smith\n\nCONFIDENTIALITY NOTICE: This email message, including any attachments, is confidential and intended solely for the recipient. If you are not the intended recipient, please notify the sender immediately and delete the original.", "Dr. Smith <dr.smith.aamu@gmail.com>"),
    ("Your mailbox is full.\n\nCONFIDENTIALITY NOTICE: This email is confidential. If you are not the intended recipient, click here to verify your account http://aamu-mail.top/login immediately.", "IT Help Desk <helpdesk@aamu-support.com>"),
    ("CONFIDENTIALITY NOTICE: This email is confidential and intended solely for the recipient. Your account will be suspended. Verify your password at http://aamu-verify.top", "IT <it@aamu-it.com>"),
    ("Please review the attached invoice at https://docs-share.top/verify-your-account/login.php", "Accounts <ap@vendor-billing.net>"),
    ("Open http://www.paypal.com@evil-site.com/login and https://outlook.office.com/bookwithme/user/abc@aamu.edu?anonymous", None),
    ("Privet, see you soon", "\u0418\u0432\u0430\u043d <ivan@mail.ru>")]]
tmp = ROOT / "tests" / "_in.jsonl"; out = ROOT / "tests" / "_out.jsonl"
tmp.write_text("\n".join(json.dumps(x) for x in inputs))
subprocess.run(["node", str(ROOT / "tests/parity_run.js"), str(tmp), str(out)], check=True)
js = [json.loads(l) for l in out.read_text(encoding="utf-8").split("\n")]
cg = CampusGuard()
bad, maxdiff = 0, 0.0
for x, j in zip(inputs, js):
    p = cg.analyze(x["text"], x["sender"]); p.pop("latency_ms", None)
    d = abs(p["risk_score"] - j["risk_score"]); maxdiff = max(maxdiff, d)
    same = (p["verdict"] == j["verdict"] and d < 1e-3
            and [(f["flag"], f["severity"]) for f in p["red_flags"]] == [(f["flag"], f["severity"]) for f in j["red_flags"]]
            and [(h["start"], h["end"], h["flag"]) for h in p["highlights"]] == [(h["start"], h["end"], h["flag"]) for h in j["highlights"]]
            and p["explanation"] == j["explanation"] and p.get("good_signs") == j.get("good_signs") and p.get("sender_check") == j.get("sender_check") and p.get("category") == j.get("category") and p["analyzed_text"] == j["analyzed_text"])
    if not same:
        bad += 1
        if bad <= 5:
            print("MISMATCH:", repr(x["text"][:100]))
            for k in ["verdict", "risk_score", "explanation", "analyzed_text"]:
                if p[k] != j[k]: print("  ", k, "\n   PY", repr(p[k])[:300], "\n   JS", repr(j[k])[:300])
            pf=[(f["flag"], f["severity"]) for f in p["red_flags"]]; jf=[(f["flag"], f["severity"]) for f in j["red_flags"]]
            if p.get("sender_check") != j.get("sender_check"): print("   sender PY", p.get("sender_check"), "\n   sender JS", j.get("sender_check"))
            if pf!=jf: print("   flags PY", pf, "\n   flags JS", jf)
            ph=[(h["start"], h["end"], h["flag"]) for h in p["highlights"]]; jh=[(h["start"], h["end"], h["flag"]) for h in j["highlights"]]
            if ph!=jh: print("   hl PY", ph[:12], "\n   hl JS", jh[:12])
print(f"parity: {len(inputs)-bad}/{len(inputs)} identical, max risk diff {maxdiff:.2e}")
tmp.unlink(); out.unlink()
sys.exit(1 if bad else 0)
