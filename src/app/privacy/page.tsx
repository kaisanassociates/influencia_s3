import type { Metadata } from "next";
import Link from "next/link";
import { CmsPage } from "@/components/public/CmsPage";

export const metadata: Metadata = { title: "Privacy Policy · Influencia" };

const sections = [
  {
    title: "Who is responsible",
    body: "For information collected through this website and in connection with an Influencia event, the event organizers (the Influencia team) are responsible for its handling. For Edition 3, the event is organized by Dr. Rashid Gazzali and the Influencia team.",
  },
  {
    title: "Information we collect",
    body: "Depending on the features you use, we may collect your name, email address, mobile and optional WhatsApp number, organization, designation, department, city, participant category, registration choices, and answers to any additional form questions. We also collect your registration reference and status, consent choices, payment method and status, transaction reference, payment proof you choose to upload, and related administrative or event records. Please do not include unnecessary sensitive information in form answers or payment proofs.",
  },
  {
    title: "How we use information",
    body: "We use information to process and manage registrations, verify payments, administer scholarships and waitlists, contact you about your registration or event, provide attendance check-in and certificates, respond to requests, protect the website and event, maintain financial and administrative records, and meet legal obligations.",
  },
  {
    title: "Messages and consent",
    body: "We may send essential service messages about your registration, payment, or event. Optional WhatsApp updates are sent only if you opt in. You can withdraw that opt-in by contacting the organizers; this does not affect essential messages or processing already carried out.",
  },
  {
    title: "Payments",
    body: "Available payment options may include a third-party checkout provider such as Razorpay or offline methods. The payment provider processes payment details under its own privacy terms. The organizers receive payment and transaction information needed to verify and administer your registration; do not send card numbers, security codes, passwords, or one-time passcodes to the organizers.",
  },
  {
    title: "When we share information",
    body: "We share information with authorized event staff who need it to run the event and with service providers that support website hosting, registration data storage, payment processing, email, WhatsApp messaging, security, and performance measurement. Depending on the feature and configuration, these providers may include Supabase, Vercel, Razorpay, Google/Gmail, and Meta/WhatsApp. We do not sell your personal information. We may also disclose information when required by law or reasonably necessary to protect people, the event, or our rights.",
  },
  {
    title: "External websites and services",
    body: "Links, embedded media, payment checkout, and messaging may take you to services operated by others. Their privacy practices are governed by their own notices, not this policy. Please review those notices before using the services.",
  },
  {
    title: "Cookies and technical information",
    body: "The website uses necessary technical storage, including session cookies for authorized administration. Vercel Speed Insights is used to measure website performance and may process technical usage data under Vercel's terms. Your browser may also share standard technical information when requesting web pages. This site does not use this statement to promise that every third-party service has identical cookie practices.",
  },
  {
    title: "How long we keep information",
    body: "We retain information for as long as reasonably necessary to manage the event and registrations, maintain payment, attendance, certificate, security, and audit records, resolve disputes, and meet legal requirements. Retention periods may differ by record type. When information is no longer needed, we will take reasonable steps to delete or de-identify it, subject to technical and legal requirements.",
  },
  {
    title: "Security",
    body: "We use access controls and other reasonable technical and organizational measures to protect information. No website, transmission, or storage system can be guaranteed completely secure. Please use the official website and contact the organizers if you suspect misuse of your registration information.",
  },
  {
    title: "Where information is processed",
    body: "Our service providers may process or store information in locations where they or their infrastructure operate, which may be outside your state or country. Where required, such processing is subject to applicable law and appropriate provider safeguards.",
  },
  {
    title: "Your choices and requests",
    body: "You may ask the organizers to access or correct information you provided, raise a privacy concern, or request deletion. We will consider and respond to requests in accordance with applicable law; some records may need to be retained for event administration, financial records, security, or legal obligations. You may withdraw optional WhatsApp consent at any time.",
  },
  {
    title: "Children and information about others",
    body: "If you provide information about another person, make sure you are authorized to do so and that the information is accurate. Where a participant is a child or applicable law requires a parent or guardian to act, that parent or guardian should contact the organizers and provide any required consent.",
  },
  {
    title: "Changes to this policy",
    body: "We may update this policy when our event, website, or data practices change. The latest version and its effective date will be published on this page. Material changes will be communicated where required by law.",
  },
];

export default function Page() {
  return (
    <CmsPage slug="privacy" title="Privacy Policy" eyebrow="Legal">
      <p className="mb-8 text-sm opacity-70">Effective date: 16 December 2026</p>
      <div className="space-y-7">
        {sections.map((section) => (
          <section key={section.title}>
            <h2 className="font-display text-xl">{section.title}</h2>
            <p className="mt-2 opacity-80">{section.body}</p>
          </section>
        ))}
        <section>
          <h2 className="font-display text-xl">Contact us</h2>
          <p className="mt-2 opacity-80">
            For questions or requests about your personal information, use our{" "}
            <Link href="/contact" className="underline underline-offset-4">Contact page</Link>{" "}
            or call the Office at +91 8589990060.
          </p>
        </section>
      </div>
    </CmsPage>
  );
}
