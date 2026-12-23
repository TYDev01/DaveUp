import type { Metadata } from "next";
import { LegalPage, type LegalSection } from "@/components/LegalPage";

export const metadata: Metadata = {
  title: "Terms and Conditions · DaveUp",
  description: "The terms for using DaveUp: accounts, organizations, plans and payments, your content and acceptable use.",
};

// Written from how DaveUp works today (Nov 2026). Have it reviewed by a lawyer
// before relying on it, and update it when plans or features change.
const SECTIONS: LegalSection[] = [
  {
    title: "What DaveUp is",
    body: (
      <>
        <p>
          DaveUp is a discipleship and growth app provided by <b>Airfesters Limited</b>, Uyo, Nigeria. It helps organizations (churches, fellowships, businesses, schools and mentoring groups) pair people with a discipler, mentor or coach, see growth in faith and impact, and keep in touch through chats, calls, a private journal, training and a library.
        </p>
        <p>By creating an account or using DaveUp you agree to these terms and to our Privacy Policy. If you use DaveUp for an organization, you confirm you may agree for it.</p>
      </>
    ),
  },
  {
    title: "Accounts",
    body: (
      <ul>
        <li>One person, one account. Sign in with an email code, your phone number or Google. Do not share your account or sign-in codes.</li>
        <li>Give your real name and keep your contact details up to date.</li>
        <li>You can belong to several organizations with one account. Your journal stays with you; each organization sees only what you share with it.</li>
        <li>You are responsible for what happens under your account. Tell us at once at support@daveup.app if you think someone else has used it.</li>
      </ul>
    ),
  },
  {
    title: "Organizations, leaders and members",
    body: (
      <ul>
        <li>An organization is created by a person who becomes its first administrator. DaveUp may verify organizations before they are listed, and may pause one that breaks these terms.</li>
        <li>Administrators approve who joins, who may disciple others and who leads cells. They must treat members&apos; information with care and use it only to run their organization on DaveUp.</li>
        <li>Disciplers walk with up to 12 people at a time. Either person may end a discipleship relationship.</li>
        <li>Leaders and administrators do not read members&apos; private chats or journals.</li>
      </ul>
    ),
  },
  {
    title: "Plans, payments and billing",
    body: (
      <ul>
        <li>Basic is free. Paid plans are priced per leader (a person who disciples others) and are shown, with what they include, on the pricing page and in Plan and billing before you pay.</li>
        <li>Payments are taken in Naira through Paystack by card, bank transfer or USSD. A plan starts once Paystack confirms the payment.</li>
        <li>Plans renew at the end of each month or year. With a saved card the renewal is charged automatically; otherwise we remind you to pay. You can cancel any time; the plan stays until the end of the paid period.</li>
        <li>Upgrades start straight away, with credit for the unused part of the current period. Smaller plans start when the paid period ends.</li>
        <li>If a renewal is not paid, everything keeps working for 14 days. After that the organization returns to Basic. Nothing is deleted and nobody loses their own journal, but no more leaders or members can be added beyond the Basic limits.</li>
        <li>Paid periods are not refunded part way through, except where the law requires it or we agree otherwise. Prices may change; we tell administrators before a change applies to them.</li>
      </ul>
    ),
  },
  {
    title: "Your content",
    body: (
      <ul>
        <li>What you write and share (journal entries, messages, files, notes, training and library content) stays yours.</li>
        <li>You give us permission to store, show and send it only as needed to run DaveUp for you and the people you share it with.</li>
        <li>Only share what you have the right to share. Organizations are responsible for the training and library content they publish.</li>
        <li>You can delete journal entries and your own messages at any time.</li>
      </ul>
    ),
  },
  {
    title: "Acceptable use",
    body: (
      <>
        <p>Do not use DaveUp to:</p>
        <ul>
          <li>harass, threaten, exploit or harm anyone, including spiritual or emotional manipulation;</li>
          <li>share anything unlawful, hateful, sexually explicit, or that harms children;</li>
          <li>pretend to be someone else, or join an organization you do not belong to;</li>
          <li>send spam, or try to break, overload or get around DaveUp&apos;s security;</li>
          <li>collect other people&apos;s information beyond what DaveUp shows you for its purpose.</li>
        </ul>
        <p>You can block anyone. We may remove content, or suspend accounts or organizations, that break these rules.</p>
      </>
    ),
  },
  {
    title: "AI features",
    body: <p>DaveUp does not currently include AI features. If we add them, AI will only suggest: you decide what to keep, change or share, and you are responsible for what you send.</p>,
  },
  {
    title: "Recordings",
    body: <p>Calls on DaveUp are not recorded. Do not record calls with other tools without the agreement of everyone in the call.</p>,
  },
  {
    title: "Children and teens",
    body: (
      <p>
        You must be at least 13 to use DaveUp. If you are under 18, use DaveUp only with the knowledge of a parent or guardian, through an organization responsible for you. Organizations that include young people must follow the law and their own safeguarding rules.
      </p>
    ),
  },
  {
    title: "Third party services",
    body: (
      <p>
        DaveUp relies on other services, such as Paystack for payments, Google for Google sign-in, and providers for hosting, files, email, text messages and calls. Their own terms may also apply when you use them. Videos and links in training or the library may lead to other websites, which we do not control.
      </p>
    ),
  },
  {
    title: "Availability and changes",
    body: (
      <p>
        We work to keep DaveUp available and safe, but we cannot promise it will always be uninterrupted or error free. We improve DaveUp over time and may change or remove features. If a change takes away something important on a paid plan, we tell administrators first.
      </p>
    ),
  },
  {
    title: "Ending your use",
    body: (
      <p>
        You can stop using DaveUp at any time and delete your account in Account settings, under Your data. It is deleted 14 days after you ask, and you can change your mind until then. If you are the only administrator of an organization with other members, make someone else an administrator first. Administrators can cancel their organization&apos;s plan in Plan and billing. We may suspend or close accounts or organizations that seriously or repeatedly break these terms; where we can, we warn first.
      </p>
    ),
  },
  {
    title: "Our responsibility",
    body: (
      <p>
        DaveUp supports discipleship, mentoring and growth. It is not professional counselling, medical, legal or financial advice. To the extent the law allows, we are not liable for indirect losses, and our total liability to an organization is limited to what it paid us in the 12 months before the claim. Nothing here limits rights you have by law.
      </p>
    ),
  },
  {
    title: "Law and disputes",
    body: <p>These terms are governed by the laws of the Federal Republic of Nigeria. Please contact us first so we can try to resolve any problem; otherwise disputes go to the courts of Nigeria.</p>,
  },
  {
    title: "Changes to these terms",
    body: <p>When we change these terms we update the date at the top. If the change matters, we tell you in the app or by email before it takes effect. Continuing to use DaveUp after that means you accept the new terms.</p>,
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

export default function TermsPage() {
  return (
    <LegalPage
      title="Terms and Conditions"
      updated="23 December 2026"
      summary={["One person, one account.", "Paid plans are per leader. Cancel any time.", "Your journals and private notes stay yours.", "Be kind and lawful. You can block anyone."]}
      sections={SECTIONS}
      other={{ href: "/privacy", label: "Privacy Policy" }}
    />
  );
}
