# Privacy policy — Bino (payments and maintenance services)

> **Note:** A legal document requires attorney approval. Adapt it to the company name, contact details, and jurisdiction. Contact details also appear on `/contact`.

Updated: 2026-12-28

## What data is collected

- **Phone number** — of ticket reporters (residents), workers, and managers, and an optional phone on the payment page — for communication, verification, and payment confirmations.
- **Email address** — on the payment page (if entered) to send a payment confirmation; and operational manager emails for account sign-in.
- **Name** — display names of residents, workers, and managers for operations.
- **User ID** — internal account identifier for authentication, resident/organization assignment, and system operation.
- **Ticket description / user content** — free text, notes, WhatsApp message metadata needed for operations, and attachments (**images / video**) for maintenance documentation and handling.
- **Location / building** — assignment to a project or business address as entered in the system or forms (no continuous GPS tracking in the app).
- **Billing and payment details** — amount, charge title, payment status, and technical identifiers from the payment processor (we do not store a full credit-card number).
- **Technical identifiers** — operational logs, WhatsApp message IDs to prevent duplicates and for security, and a device identifier for push notifications in the iOS app (not for advertising tracking).
- **Product interaction** — internal operational navigation metrics (for example manager screen views) to improve the product and security — **not** for third-party advertising.
- **Public-site browsing data (browser / PWA only)** — Google Analytics 4 measures views of public marketing pages only. **The App Store iOS app (WKWebView shell) does not load GA4 and does not perform advertising tracking**; there is no advertising SDK and no App Tracking Transparency prompt because there is no tracking.
- **Connected mailbox (optional)** — when a manager connects a Gmail or Outlook mailbox to collect invoices, access is read-only. Messages with attachments or with an invoice or receipt subject are scanned, and only identified expense documents are stored, together with sender, subject, and message ID. Bino does not send, delete, or change mailbox messages.
- **Bank data (optional)** — the building bank-account details and account movements (date, amount, description, and payer name), received from an open-banking connection or a movements file uploaded by the manager, to match payments and expenses.
- **Invoices and accounting documents** — invoice and receipt files, vendor name, amount and date, and receipts issued to residents.
- **Standing order (optional)** — when a resident agrees to save a card, we store the customer ID at the payment processor, last four digits, maximum amount, and consent time. Card details themselves are stored only by the payment processor.
- **Automated messages** — content of messages sent on behalf of the management company, delivery state and recipient replies, and opt-out requests.
- **Worker profile** — specialties, working hours, and assigned buildings, as set by the manager for ticket assignment.

## Use of details

Details are used only to operate the site, app, and system: handling tickets, sending payment links and payment confirmations, operational support, internal operational analytics, and security. We will not sell user details to third parties for marketing or cross-app advertising tracking, except infrastructure and payment providers required to run the service (for example SMS, email, payment processor, cloud hosting).

## Automation, artificial intelligence, and service providers

Automated actions are off by default, and each management company chooses which ones to enable. When they are on, information is used to assign tickets, coordinate visits, verify repairs, send charges and reminders, match payments, and record expenses. A resident can request removal from automated messages and cancel a standing order on the payment page.

Service providers that may process information to operate the service:

- **Composio** — secure read-only connection to the management company’s mailbox.
- **Financy** — receiving bank movements through open banking.
- **SUMIT** — issuing receipts, recording expenses, and card payment processing.
- **AI providers** — through Vercel AI Gateway, to draft messages, receive WhatsApp requests, and read scanned invoices. Only the content required for the action is sent, and the manager can turn invoice reading off.
- **Meta (WhatsApp) and SMS provider** — sending operational messages.

Use of information received from Google APIs complies with the Google API Services User Data Policy, including Limited Use requirements. This information is not used for advertising and is not used to train general AI models.

## Storage and security

We take customary precautions to keep information confidential, as far as possible. Data is stored with infrastructure providers (for example Supabase / Vercel) as chosen by the operator. Credit-card details are processed by the payment processor and are not stored in full in Bino systems.

## How long data is kept

- **Open** tickets — as long as needed for handling.
- **Closed** tickets — operational recommendation: up to **24 months**, unless the law requires otherwise.
- Payment / charge records — according to the management company’s operational and accounting needs and the law.
- Operational logs — a shorter period as needed (for example 90 days).
- Mailbox connection — until the manager disconnects it or the connecting account is deleted.
- Standing order — until the resident or manager cancels it, or until the company account is deleted.

## User rights

You may send a request to delete, access, or update data under applicable law, through the contact page (`/contact`) or the email listed there, including the phone / email used in the service. We will reply within a reasonable time and delete/separate data as required by law.

## Contact

For privacy questions, see `/contact` and the business details shown there and in the footer of service pages.
