// Fictional demo content for "Lumen Desk", a made-up helpdesk SaaS with four LLM features.
// Every name, order number and message here is invented.
import type { Criterion } from "../shared/schema.ts";

export interface Ticket {
  ref: string;
  customer: string;
  text: string;
  issue: string;
  want: string;
  wantHints: string[];
  sentiment: "calm" | "frustrated" | "angry" | "urgent" | "polite";
  sentimentHints: string[];
}

export const TICKETS: Ticket[] = [
  {
    ref: "A-10293", customer: "Priya N.",
    text: "Hi, I was charged twice for order A-10293 this morning, $149 each. I only placed one order. This is the second time this has happened and I'm honestly fed up. Please refund the duplicate charge today.",
    issue: "Duplicate $149 charge on one order", want: "a refund of the duplicate charge", wantHints: ["refund"],
    sentiment: "angry", sentimentHints: ["angry", "fed up", "upset"],
  },
  {
    ref: "A-10411", customer: "Marco D.",
    text: "Order A-10411 arrived today and the monitor screen is cracked in the corner. The box looked fine. Can you send a replacement? I need it for work next week.",
    issue: "Monitor arrived with a cracked screen", want: "a replacement before next week", wantHints: ["replacement", "replace"],
    sentiment: "frustrated", sentimentHints: ["frustrated", "needs it for work"],
  },
  {
    ref: "A-10477", customer: "Hannah K.",
    text: "After resetting my password (account ref A-10477) I get 'session expired' every time I log in. Our whole team is locked out of the shared inbox. Please help ASAP.",
    issue: "Login loop after password reset; team locked out", want: "account access restored", wantHints: ["access", "log in", "login", "unlock"],
    sentiment: "urgent", sentimentHints: ["urgent", "asap", "locked out"],
  },
  {
    ref: "A-10502", customer: "Tomás R.",
    text: "We're on the monthly Pro plan (subscription A-10502) and want to move to annual. How does proration work, and do we keep our current seats?",
    issue: "Wants to switch Pro monthly to annual", want: "proration details for an annual upgrade", wantHints: ["proration", "annual", "upgrade"],
    sentiment: "calm", sentimentHints: ["calm", "neutral"],
  },
  {
    ref: "A-10533", customer: "Grace L.",
    text: "Since yesterday's update the CSV export (workspace A-10533) produces an empty file. We send this report to finance every Friday. When will this be fixed?",
    issue: "CSV export returns an empty file since the last update", want: "an ETA for the fix", wantHints: ["eta", "fix", "when"],
    sentiment: "frustrated", sentimentHints: ["frustrated", "annoyed"],
  },
  {
    ref: "A-10561", customer: "Owen B.",
    text: "Please cancel subscription A-10561 at the end of this billing period. Can you confirm there will be no further charges? Thanks for everything.",
    issue: "Cancellation at end of billing period", want: "confirmation of no further charges", wantHints: ["confirm", "no further charges", "cancel"],
    sentiment: "calm", sentimentHints: ["calm", "polite"],
  },
  {
    ref: "A-10588", customer: "Ines F.",
    text: "Invoice A-10588 is missing our VAT number (DE 811 234 567). Our accountant can't process it without it. Could you reissue the invoice?",
    issue: "Invoice missing VAT number", want: "a reissued invoice with the VAT number", wantHints: ["reissue", "corrected invoice", "vat"],
    sentiment: "calm", sentimentHints: ["calm", "neutral"],
  },
  {
    ref: "A-10620", customer: "Daniel W.",
    text: "Order A-10620 was supposed to arrive 9 days ago. Tracking hasn't updated in a week. Either tell me where it is or refund me. This is ridiculous.",
    issue: "Shipment 9 days late, tracking stale", want: "a tracking update or a refund", wantHints: ["refund", "tracking"],
    sentiment: "angry", sentimentHints: ["angry", "ridiculous"],
  },
  {
    ref: "A-10644", customer: "Sofia M.",
    text: "Our integration (API key A-10644) is getting 429s at around 40 requests/second since this morning, and our checkout depends on it. We need a higher limit today. Happy to upgrade if needed. Logs attached: bursts at 09:00 UTC, 09:15 UTC and 09:40 UTC, all from the eu-west region.",
    issue: "API rate-limited (429) at ~40 rps, blocking checkout", want: "a higher rate limit today", wantHints: ["limit", "rate limit", "increase"],
    sentiment: "urgent", sentimentHints: ["urgent", "today", "blocking"],
  },
  {
    ref: "A-10679", customer: "Aiko T.",
    text: "Hello! Order A-10679 came in size M but I ordered L. Could I exchange it? No rush at all, thank you.",
    issue: "Wrong size delivered (M instead of L)", want: "an exchange for size L", wantHints: ["exchange"],
    sentiment: "polite", sentimentHints: ["polite", "calm", "no rush"],
  },
];

export const SUMMARY_TEMPLATES: Record<string, string> = {
  v1: `Summarize the following support ticket for a support agent. Include who the customer is, what happened, what they want, and the tone of the message.

Ticket:
{{ticket}}`,
  v2: `You summarize support tickets for agents.
Rules:
- Start with the order or reference ID.
- One line for the issue, one line for what the customer wants.
- End with "Sentiment: calm | polite | frustrated | angry | urgent".
- Max 60 words.

Ticket:
{{ticket}}`,
  v3: `Summarize this ticket in one or two short sentences. Be brief.

{{ticket}}`,
};

/** What each prompt version tends to produce. v3 drops the reference ID on some tickets. */
export function summaryFor(version: string, t: Ticket, i: number): string {
  if (version === "v1") {
    const pad = i % 3 === 0 ? " The agent should acknowledge the inconvenience, verify the details on file against our records, and reply within the standard response window for this customer's plan tier. If a refund or credit is involved, note the amount and the payment method on the ticket." : "";
    return `The customer, ${t.customer}, is writing in about ${t.ref}. ${t.issue}. They are asking for ${t.want}. The overall tone of the message is ${t.sentiment}.${pad}`;
  }
  if (version === "v2") {
    if (t.ref === "A-10644")
      return `${t.ref}: ${t.issue}. The customer reports bursts at 09:00, 09:15 and 09:40 UTC from eu-west, says checkout depends on the integration and offers to upgrade their plan if that is what it takes to raise the limit, and asks whether a dedicated limit is available for peak sales events. Wants: ${t.want}. Sentiment: ${t.sentiment}.`;
    return `${t.ref}: ${t.issue}.\nWants: ${t.want}.\nSentiment: ${t.sentiment}.`;
  }
  // v3: shorter and cheaper, but loses the reference on three tickets.
  const dropsRef = ["A-10293", "A-10533", "A-10620"].includes(t.ref);
  return dropsRef ? `${t.issue}; customer wants ${t.want}.` : `${t.ref}: ${t.issue}; wants ${t.want} (${t.sentiment}).`;
}

export function summaryCriteria(t: Ticket): Criterion[] {
  return [
    { id: "ref", type: "contains", value: t.ref, label: `Mentions ${t.ref}` },
    { id: "len", type: "max_words", value: 60, label: "At most 60 words" },
    { id: "want", type: "rubric", label: "States what the customer is asking for", hints: t.wantHints },
    { id: "tone", type: "rubric", label: "Captures the customer's sentiment or urgency", hints: t.sentimentHints },
  ];
}

// ---- Intent routing ---------------------------------------------------------
export const INTENTS = ["billing", "refund", "bug", "account_access", "cancellation", "sales"] as const;

export const INTENT_TEMPLATES: Record<string, string> = {
  v1: `Classify the customer message into one of: billing, refund, bug, account_access, cancellation, sales.
Answer with the label only.

Message: {{message}}`,
  v2: `Classify the customer message into one of: billing, refund, bug, account_access, cancellation, sales.
Answer with the label only.

Examples:
"Why was I charged $20 more this month?" -> billing
"I want my money back for the broken charger" -> refund
"Do you offer volume discounts for 200 seats?" -> sales

Message: {{message}}`,
};

export const INTENT_CASES: { id: string; message: string; label: string; v1: string; v2: string }[] = [
  { id: "i01", message: "I was charged twice this month, can you look into it?", label: "billing", v1: "billing", v2: "billing" },
  { id: "i02", message: "The item broke after two days, I'd like my money back.", label: "refund", v1: "billing", v2: "refund" },
  { id: "i03", message: "Export button does nothing in Safari.", label: "bug", v1: "bug", v2: "bug" },
  { id: "i04", message: "My 2FA codes stopped working and I can't get in.", label: "account_access", v1: "account_access", v2: "account_access" },
  { id: "i05", message: "Please close my account at the end of the month.", label: "cancellation", v1: "cancellation", v2: "cancellation" },
  { id: "i06", message: "Do you have an enterprise plan with SSO for 300 users?", label: "sales", v1: "account_access", v2: "sales" },
  { id: "i07", message: "Why did my invoice go up from $49 to $59?", label: "billing", v1: "billing", v2: "billing" },
  { id: "i08", message: "Refund the annual plan, we switched vendors.", label: "refund", v1: "refund", v2: "cancellation" },
  { id: "i09", message: "The dashboard shows yesterday's numbers twice.", label: "bug", v1: "bug", v2: "bug" },
  { id: "i10", message: "Password reset email never arrives.", label: "account_access", v1: "account_access", v2: "account_access" },
  { id: "i11", message: "Can we get a quote for adding 50 seats?", label: "sales", v1: "billing", v2: "sales" },
  { id: "i12", message: "Stop renewing my subscription please.", label: "cancellation", v1: "cancellation", v2: "cancellation" },
];

// ---- Other production features (traffic only) ---------------------------------
export const REPLY_TEMPLATES: Record<string, string> = {
  v1: `Draft a reply to this customer as a Lumen Desk support agent. Be {{tone}}.

Ticket summary:
{{summary}}`,
  v2: `Draft a reply to this customer as a Lumen Desk support agent.
- Tone: {{tone}}.
- Acknowledge the problem in the first sentence.
- Give one concrete next step and a timeframe.
- Sign off as "{{agent}}, Lumen Desk Support".

Ticket summary:
{{summary}}`,
};

export const KB_TEMPLATES: Record<string, string> = {
  v1: `Answer the question using only the help-center articles below. Cite article titles in brackets.

{{articles}}

Question: {{question}}`,
  v2: `Answer the question using only the help-center articles below.
Cite article titles in brackets. If the articles don't answer it, say so and suggest contacting support.

{{articles}}

Question: {{question}}`,
};

export const KB_QUESTIONS: { q: string; section: string; a: string }[] = [
  { q: "How do I set up SSO with Okta?", section: "security", a: "Go to Settings → Security → SSO, choose Okta, and paste your metadata URL [Configuring SAML SSO]. SSO is available on the Business plan and above [Plans and limits]." },
  { q: "Can I export tickets to CSV?", section: "reporting", a: "Yes. Open Reports → Tickets, pick a date range and click Export CSV [Exporting reports]. Exports over 50k rows are emailed to you [Large exports]." },
  { q: "What happens to my data if I cancel?", section: "billing", a: "Your workspace becomes read-only for 30 days, then is deleted [Cancelling your plan]. You can export everything before then [Data export]." },
  { q: "How do macros work?", section: "automation", a: "Macros apply a saved set of actions (tags, status, reply text) to a ticket in one click [Using macros]. Admins can share macros with the whole team [Team macros]." },
  { q: "Is there an API rate limit?", section: "developers", a: "The REST API allows 50 requests per second per workspace on Pro and 200 on Business [API rate limits]. Responses over the limit return HTTP 429 with a Retry-After header [Handling 429s]." },
  { q: "How do I add a teammate?", section: "account", a: "Go to Settings → Team → Invite, enter their email and choose a role [Managing teammates]. Each teammate uses one seat [Seats and billing]." },
];

export const TONES = ["friendly", "formal", "empathetic"];
export const AGENTS = ["Maya", "Jonas", "Leila", "Sam", "Ravi"];
export const LOCALES = ["en-US", "en-GB", "de-DE", "fr-FR", "es-ES"];
export const TIERS = ["free", "pro", "business", "enterprise"];
