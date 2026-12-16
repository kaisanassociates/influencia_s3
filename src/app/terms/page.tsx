import type { Metadata } from "next";
import { CmsPage } from "@/components/public/CmsPage";

export const metadata: Metadata = { title: "Terms and Conditions · Influencia" };

const terms = [
  {
    title: "About these terms",
    body: "These terms apply to your use of the Influencia website and your registration for an Influencia event. By using the website or submitting a registration, you agree to these terms.",
  },
  {
    title: "Event information",
    body: "Event dates, venue, programme, speakers, fees, and other details are published for the relevant edition and may be updated. Please check the latest information on this website or contact the organizers before relying on it.",
  },
  {
    title: "Registration details",
    body: "You must provide accurate, current information and update the organizers if it changes. A registration is subject to availability, any stated deadline, and confirmation by the organizers.",
  },
  {
    title: "Registration confirmation",
    body: "Submitting a form or receiving a reference number does not by itself guarantee a seat. Your registration status page or a confirmation from the organizers will show whether your place is confirmed.",
  },
  {
    title: "Capacity and waitlists",
    body: "Places are limited. If an edition offers a waitlist, joining it does not guarantee admission; the organizers will contact you if a place becomes available.",
  },
  {
    title: "Fees and payment",
    body: "The fee and available payment methods are shown during registration or checkout. Your selected payment method may have separate terms, processing steps, or charges disclosed by its provider.",
  },
  {
    title: "Payment verification",
    body: "For payment methods requiring proof, submit genuine and legible proof using the instructions shown. A payment remains pending until it is verified. Do not send card details, passwords, or one-time passcodes to the organizers.",
  },
  {
    title: "Scholarships and discounts",
    body: "Scholarships or discounts are available only when offered for the relevant edition and are subject to the stated eligibility and organizer approval. An approved scholarship adjusts the amount payable; it is not itself a cash refund.",
  },
  {
    title: "Cancellations and refunds",
    body: "Any cancellation, transfer, or refund terms specific to an edition will be communicated by the organizers. Where no separate terms are stated, contact the organizers before assuming that a cancellation or refund is available. Actual refunds are handled and recorded separately from scholarships.",
  },
  {
    title: "Changes to the event",
    body: "The organizers may make reasonable changes to the programme, speakers, schedule, venue, or delivery arrangements. If a material change affects your registration, the organizers will use the contact details you provided to share available information or options.",
  },
  {
    title: "Your conduct",
    body: "You agree to behave respectfully, follow reasonable instructions from event staff, and avoid conduct that disrupts the event, threatens safety, or infringes another person's rights.",
  },
  {
    title: "Admission and removal",
    body: "The organizers may refuse or end a person's participation where reasonably necessary for safety, legal compliance, or to address serious disruption or a breach of these terms. This does not limit any rights you have under applicable law.",
  },
  {
    title: "Materials and intellectual property",
    body: "Website content, event materials, branding, and recordings are owned by or licensed to their respective rights holders. You may use them for personal, non-commercial purposes; copying, publishing, selling, or adapting them requires permission unless the law allows it.",
  },
  {
    title: "Photography and recording",
    body: "An event may be photographed or recorded. The organizers will provide appropriate notice and obtain any consent required by law before using identifiable images or recordings for promotional purposes. Please contact the organizers if you have a concern.",
  },
  {
    title: "Your submissions",
    body: "You are responsible for information and files you submit, including payment proofs. You must have the right to provide them and must not submit unlawful, misleading, harmful, or third-party confidential material.",
  },
  {
    title: "Website availability",
    body: "The website is provided to support event information and registration. The organizers may maintain, update, suspend, or discontinue parts of it and do not guarantee uninterrupted or error-free access.",
  },
  {
    title: "Third-party services",
    body: "Payments, communications, maps, media, and other features may use third-party services. Their own terms and privacy notices apply to their services; the organizers are not responsible for independent services outside their control.",
  },
  {
    title: "Privacy",
    body: "The Privacy Policy explains how personal information is collected and used. By registering, you acknowledge that policy. Optional WhatsApp updates are sent only where you have opted in; you may withdraw that choice by contacting the organizers.",
  },
  {
    title: "Limits and legal rights",
    body: "Nothing in these terms excludes or limits liability where applicable law does not allow it, or removes consumer rights that cannot be waived. To the extent permitted by law, the organizers are not responsible for indirect losses arising from use of the website or attendance at the event.",
  },
  {
    title: "Questions, updates, and applicable law",
    body: "These terms are governed by applicable Indian law. Contact the organizers through the Contact page to ask a question or raise a concern. The organizers may update these terms by publishing a revised version here; the version applicable to an event will be identified by its effective date.",
  },
];

export default function Page() {
  return (
    <CmsPage slug="terms" title="Terms and Conditions" eyebrow="Legal">
      <p className="mb-8 text-sm opacity-70">Effective date: 16 December 2026</p>
      <ol className="list-decimal space-y-6 pl-6">
        {terms.map((term) => (
          <li key={term.title} className="pl-2">
            <h2 className="font-display text-xl">{term.title}</h2>
            <p className="mt-2 opacity-80">{term.body}</p>
          </li>
        ))}
      </ol>
    </CmsPage>
  );
}
