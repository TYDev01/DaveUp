import type { Metadata } from "next";
import { LegalPage, type LegalSection } from "@/components/LegalPage";

export const metadata: Metadata = {
  title: "Privacy Policy · DaveUp",
  description: "How DaveUp collects, uses, shares and protects your personal data, and your rights under the Nigeria Data Protection Act 2023.",
};

// Written from what DaveUp actually does today (Nov 2026). Update this page when
// data handling changes, and have it reviewed by a lawyer before relying on it.
const SECTIONS: LegalSection[] = [
  {
    title: "The short version",
    body: (
      <>
        <p>DaveUp helps people grow in faith and in their work, with a discipler, mentor or coach, inside the organization they belong to. To do that we keep a small amount of information about you and what you choose to write.</p>
        <ul>
          <li>Your journal is private unless you share an entry, one at a time.</li>
          <li>Leaders and administrators do not read your private chats or your journal.</li>
          <li>We do not sell your data and DaveUp shows no advertising.</li>
          <li>You can download a copy of your data or delete your account yourself, at any time.</li>
        </ul>
      </>
    ),
  },
  {
    title: "Who is responsible for your data",
    body: (
      <>
        <p>
          DaveUp is provided by <b>Airfesters Limited</b>, Uyo, Nigeria (&quot;DaveUp&quot;, &quot;we&quot;). We are the data controller for your account and for how the service works.
        </p>
        <p>
          The organization you join (for example your church, fellowship or company) decides who may join it, who leads its cells and who may disciple others. For the records it manages about its own members, it acts together with us, and it must use them only as described here.
        </p>
        <p>Questions about your data: support@daveup.app.</p>
      </>
    ),
  },
  {
    title: "What we collect",
    body: (
      <>
        <p>
          <b>From you:</b>
        </p>
        <ul>
          <li>Your name, email address and phone number, and whether you have confirmed them.</li>
          <li>If you sign in with Google: your Google account ID, name and email address.</li>
          <li>If an organization invites you by email: your email address and, if they add them, your name and department. We delete these when you answer, or within 60 days of the last invitation if you don&apos;t.</li>
          <li>The organizations you join or ask to join, your department and how you want to take part.</li>
          <li>Discipleship: your relationships, assessment answers and scores, monthly checks, growth plans, practice logs, meetings and meeting notes.</li>
          <li>Your journal entries, and which ones you share with your discipler.</li>
          <li>Messages, files you share, and the people you block.</li>
          <li>Training progress, and content you add to training or the library if you are an administrator.</li>
        </ul>
        <p>
          <b>When you pay (administrators):</b> a billing email address, what was bought, amounts and dates. Card details are entered on Paystack&apos;s own page. We never see or store your card number; we keep only a reference Paystack gives us for renewals and a label such as &quot;Visa ending 4081&quot;.
        </p>
        <p>
          <b>Automatically:</b> a sign-in cookie that keeps you signed in for up to 30 days, a record of important actions (such as approvals and plan changes) for security, and basic server logs. On your device we keep four small items: light or dark mode, your Home view, an invite code while you sign up, and a random visit id. The visit id is not linked to your account or name; we use it only to count visits to DaveUp (which pages are opened, and which site or campaign led there). We use no advertising or tracking cookies.
        </p>
        <p>
          <b>Calls:</b> audio and video pass through our call provider to reach the other people in the call. Calls are not recorded.
        </p>
      </>
    ),
  },
  {
    title: "How we use your data",
    body: (
      <ul>
        <li>To run your account, sign you in and keep it secure.</li>
        <li>To connect you with your organization, your discipler or your disciples, and your cells.</li>
        <li>To show your growth: your Faith and Impact scores, plans and progress.</li>
        <li>To send messages, files, calls and the emails you need (sign-in codes, approvals, reminders, receipts). You can turn most emails off in Account settings; sign-in codes and billing emails always send.</li>
        <li>To take payments and renew plans for organizations that choose a paid plan.</li>
        <li>To prevent abuse, keep records required by law, and fix problems.</li>
      </ul>
    ),
  },
  {
    title: "Who can see what",
    body: (
      <ul>
        <li>
          <b>Your journal:</b> only you, unless you share an entry with your discipler. You can stop sharing at any time, and sharing ends if the relationship ends.
        </li>
        <li>
          <b>Your assessments and growth:</b> you and the person walking with you in that relationship.
        </li>
        <li>
          <b>Chats:</b> only the people in the conversation. Cell chats are seen by the cell&apos;s members. Administrators can manage a cell but read its messages only if they are in it.
        </li>
        <li>
          <b>Your organization&apos;s administrators:</b> your name, contact details, department, role and status, and counts such as how many members have a discipler.
        </li>
        <li>
          <b>DaveUp staff:</b> which organizations exist, who belongs where, and how much DaveUp is used. Staff do not see message text, files, assessment answers, journals or meeting notes.
        </li>
        <li>
          <b>Other organizations:</b> nothing. Each organization&apos;s people, chats and calls stay inside it, even if you belong to several.
        </li>
      </ul>
    ),
  },
  {
    title: "AI features",
    body: (
      <p>
        DaveUp does not currently use artificial intelligence on your journal, messages or assessments. If we add AI features, we will update this policy first, say which data they use and who provides them, and AI will only suggest: people decide.
      </p>
    ),
  },
  {
    title: "Who we share data with",
    body: (
      <>
        <p>We use trusted providers to run DaveUp. They process data only on our instructions:</p>
        <ul>
          <li>
            <b>Railway</b>: hosting for our servers and database.
          </li>
          <li>
            <b>Cloudflare R2</b>: storage for files you share and library files.
          </li>
          <li>
            <b>LiveKit</b>: audio and video calls.
          </li>
          <li>
            <b>Brevo</b>: emails, including sign-in codes.
          </li>
          <li>
            <b>Termii</b>: text and WhatsApp messages for phone sign-in codes.
          </li>
          <li>
            <b>Google</b>: only if you choose Sign in with Google.
          </li>
          <li>
            <b>Paystack</b>: payments for paid plans.
          </li>
        </ul>
        <p>We may also share data if the law requires it, to protect people&apos;s safety, or if DaveUp is reorganized or sold (the new owner would be bound by this policy). We never sell personal data.</p>
      </>
    ),
  },
  {
    title: "Transfers outside Nigeria",
    body: (
      <p>
        Some of our providers store or process data outside Nigeria. When that happens we rely on the safeguards allowed by the Nigeria Data Protection Act 2023, such as contracts that require them to protect your data to the same standard.
      </p>
    ),
  },
  {
    title: "How long we keep data",
    body: (
      <ul>
        <li>Your account and what you write: while your account exists. You can delete journal entries and your own messages at any time; a deleted message&apos;s text and file are erased.</li>
        <li>Sign-in sessions end after 30 days, or when you sign out.</li>
        <li>Payment records: as long as tax and accounting law requires.</li>
        <li>Security records of important actions: as long as needed to keep DaveUp safe and resolve disputes.</li>
        <li>When you delete your account, there are 14 days in which you can change your mind. Then we delete your profile, journal, files, goals, assessments, course work and sign-in details, and you leave every organization. Messages and files you shared in chats, what you made for an organization, attendance, safety reports and payment records stay without your name, because they belong to other people or the law requires them.</li>
        <li>Encrypted backups, used only to recover from a failure: up to 35 days. What you delete is gone from them within that time.</li>
      </ul>
    ),
  },
  {
    title: "How we keep data safe",
    body: (
      <p>
        Connections are encrypted. Each organization&apos;s data is separated in the database so one organization cannot reach another&apos;s. Sign-in codes and sessions are stored only as one-way hashes. You can add two-factor sign-in to your account, and organizations can require it of their administrators. The key for your authenticator app is stored encrypted, and important actions are logged. No system is perfectly secure, so please keep your email and phone secure too.
      </p>
    ),
  },
  {
    title: "Your rights",
    body: (
      <>
        <p>Under the Nigeria Data Protection Act 2023 you can:</p>
        <ul>
          <li>know what data we hold about you and get a copy (Account settings, Your data, Download my data);</li>
          <li>correct data that is wrong (change your name and contact details in your profile);</li>
          <li>delete your data (Account settings, Your data, Delete my account), or ask us to limit how we use it;</li>
          <li>move your data to another service: the download includes a common format (JSON);</li>
          <li>ask us to stop using your data where we rely on your consent.</li>
        </ul>
        <p>
          For anything you cannot do yourself, email support@daveup.app from the address on your account. We reply within 30 days. If you are unhappy with our answer, you can complain to the Nigeria Data Protection Commission.
        </p>
      </>
    ),
  },
  {
    title: "Children and teens",
    body: (
      <p>
        DaveUp is not meant for children under 13. Young people under 18 should use DaveUp only with the knowledge of a parent or guardian, through an organization that is responsible for them. If you believe a child has given us data without that, write to us and we will delete it.
      </p>
    ),
  },
  {
    title: "Changes to this policy",
    body: <p>When we change this policy we update the date at the top. If the change matters, we tell you in the app or by email before it takes effect.</p>,
  },
  {
    title: "Contact",
    body: (
      <p>
        Airfesters Limited (DaveUp), Uyo, Nigeria. Email: <b>support@daveup.app</b>.
      </p>
    ),
  },
];

export default function PrivacyPage() {
  return (
    <LegalPage
      title="Privacy Policy"
      updated="23 December 2026"
      summary={[
        "Leaders see only what you choose to share.",
        "We never sell your data and show no ads.",
        "You can see, correct and delete your data.",
        "We follow the Nigeria Data Protection Act 2023.",
      ]}
      sections={SECTIONS}
      other={{ href: "/terms", label: "Terms and Conditions" }}
    />
  );
}
