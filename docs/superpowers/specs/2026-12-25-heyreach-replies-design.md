# LinkedIn replies through HeyReach, and approval per type of reply

**Why.** Agencies run LinkedIn outreach in HeyReach. Their replies should land in the Neqtra inbox, be answered by AI
within minutes and end in a booked meeting, as email replies do today.

**What the user sees**
- Paste a HeyReach API key. LinkedIn conversations with a reply appear in the inbox within about a minute.
- A person, an approved draft or an agent answers from the inbox. The answer goes out from the same LinkedIn profile.
- An agent set to "Send automatically" can still ask first for chosen types of reply. Unclear replies always ask.
- To book a call, the agent asks for an email address, saves it and sends the invitation there.

**Approaches**
1. *Ask HeyReach every minute* (chosen). Uses documented endpoints only, and nothing is lost when Neqtra is offline.
2. *HeyReach webhooks.* A little faster, but neither the message format nor any signature is documented.
3. *Direct LinkedIn access.* Needs LinkedIn's partner approval. Scraping is ruled out.

**Rules**
- HeyReach messages have no id: the key is a hash of thread, time and sender, so nothing is saved or answered twice.
- Threads without any reply are not imported. Group chats and blocked people are skipped. The first import covers 7 days.
- Messages from before the connection are never answered automatically.
- Sending uses the existing delivery queue, so approvals, opt-outs, takeovers and "unknown outcome" work as for email.
- A refused API key stops the connection and tells the team. A refusal for one LinkedIn profile does not.

**Not in this step:** sending through Email Bison, PlusVibe, Expandi, Aimfox and GetSales, Slack approval, follow-ups.
