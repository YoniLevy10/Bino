import {
  MARKETING_COPY_ES,
  MARKETING_COPY_FR,
  MARKETING_COPY_RU,
} from '@/lib/marketing/marketing-copy-extra'

export type MarketingLocale = 'he' | 'en' | 'fr' | 'es' | 'ru'

export type MetricCopy = {
  label: string
  value: string
  note: string
}

type ShotCopy = {
  src: string
  alt: string
  caption: string
}

type StepCopy = {
  title: string
  body: string
}

type BenefitCopy = {
  title: string
  body: string
}

type FaqCopy = {
  q: string
  a: string
}

export type MarketingCopy = {
  dir: 'rtl' | 'ltr'
  lang: MarketingLocale
  brand: string
  heroEyebrow: string
  heroVisualLabel: string
  heroBadgeTitle: string
  heroBadgeText: string
  navLabel: string
  navProduct: string
  navImpact: string
  navHow: string
  proofAria: string
  painTitle: string
  proofPoints: readonly { title: string; body: string }[]
  headline: string
  support: string
  ctaDemo: string
  /** Short label for sticky / compact demo button. */
  ctaDemoShort: string
  ctaProduct: string
  ctaLogin: string
  /** Self-serve signup — primary conversion on landing. */
  ctaSignup: string
  /** Short label for header / sticky / compact buttons. */
  ctaSignupShort: string
  /** Mid-page signup band lead (one line). */
  midSignupLead: string
  /** Short trust line under hero / closing CTAs. */
  ctaTrust: string
  langSwitchAria: string
  langHe: string
  langEn: string
  solutionTitle: string
  audienceLead: string
  audienceBody: readonly string[]
  benefitsTitle: string
  benefitsLead: string
  benefits: readonly BenefitCopy[]
  showcaseTitle: string
  showcaseLead: string
  shots: readonly ShotCopy[]
  metricsTitle: string
  metricsLead: string
  sampleNote: string
  metrics: readonly MetricCopy[]
  metricsMore: string
  howTitle: string
  howLead: string
  steps: readonly StepCopy[]
  faqTitle: string
  faqLead: string
  faq: readonly FaqCopy[]
  closingTitle: string
  footerTagline: string
  privacy: string
  terms: string
  contact: string
  guides: string
  developers: string
  waDemoText: string
}

/** Skeleton labels — must match `publicStatsForApi` HE labels (guest social proof). */
const PUBLIC_PROOF_LABELS_HE: readonly string[] = [
  'תקלות שטופלו בפלטפורמה',
  'בניינים ופרויקטים פעילים',
  'הודעות וואטסאפ תפעוליות (12 חודשים)',
  'דיירים רשומים במערכת',
]

const PUBLIC_PROOF_LABELS_EN: readonly string[] = [
  'Tickets resolved on the platform',
  'Active buildings and projects',
  'WhatsApp ops messages (12 months)',
  'Residents on the system',
]

function placeholderMetrics(labels: readonly string[]): readonly MetricCopy[] {
  return labels.map((label) => ({ label, value: '', note: '' }))
}

const HE: MarketingCopy = {
  dir: 'rtl',
  lang: 'he',
  brand: 'BINO',
  heroEyebrow: 'לחברות ניהול ואחזקת בניינים',
  heroVisualLabel: 'פניות, עובדים ותקלות במסך אחד',
  heroBadgeTitle: 'דיירים בוואטסאפ — אתם בשליטה',
  heroBadgeText: 'כל פנייה הופכת לקריאה עם סטטוס, שיוך ומעקב.',
  navLabel: 'ניווט ראשי',
  navProduct: 'המערכת',
  navImpact: 'התוצאות',
  navHow: 'איך זה עובד',
  proofAria: 'אתגרים מוכרים לחברות ניהול',
  painTitle: 'נשמע מוכר?',
  proofPoints: [
    {
      title: 'פניות מכל הכיוונים',
      body: 'וואטסאפ, טלפון, מייל — קשה לדעת מה דחוף, מי טיפל ומה נשאר פתוח.',
    },
    {
      title: 'כל בניין חדש מוסיף עומס',
      body: 'הפורטפוליו גדל, אבל הצוות לא בהכרח — ועוד בניין לא אמור להכניס עוד כאב ראש.',
    },
    {
      title: 'רודפים אחרי סטטוסים',
      body: 'במקום לנהל את העסק, מבזבזים זמן על תיאומים, תזכורות וחיפושי מידע.',
    },
  ],
  headline: 'יותר בניינים. פחות כאבי ראש.',
  support:
    'BINO עוזרת לחברות ניהול ואחזקה לנהל את פניות הדיירים, העובדים והתקלות במקום אחד — כדי שתוכלו להגדיל את העסק בלי שכל העבודה תיפול עליכם.',
  ctaDemo: 'לתיאום הדגמה אישית',
  ctaDemoShort: 'תיאום הדגמה',
  ctaProduct: 'בואו נראה איך זה עובד',
  ctaLogin: 'כניסה',
  ctaSignup: 'להרשמה למערכת',
  ctaSignupShort: 'הרשמה',
  midSignupLead: 'מוכנים להתחיל? פתחו חשבון ונלווה אתכם עד הפעלה מלאה.',
  ctaTrust: 'בלי אפליקציה לדייר · פיילוט על בניין אחד · ליווי עד הפעלה',
  langSwitchAria: 'בחירת שפה',
  langHe: 'עברית',
  langEn: 'English',
  solutionTitle: 'הגיע הזמן לנהל את העסק, במקום לרדוף אחרי תקלות.',
  audienceLead:
    'BINO בונה זיכרון תפעולי לבניין — לומדת מהיסטוריית תקלות, שיוכים וזמני טיפול, ומאחדת פניות דיירים בוואטסאפ עם מעקב עד סגירה.',
  audienceBody: [
    'במקום לרדוף אחרי הודעות ולשאול מי טיפל — יש לוח אחד לפניות, עובדים ותקלות. דיירים מדווחים בוואטסאפ; אתם משייכים לפי הקשר, עוקבים וסוגרים — ומציגים לחברת הניהול כמה זמן נחסך.',
  ],
  benefitsTitle: 'מה משתנה ביום־יום',
  benefitsLead: 'תוצאות שאפשר לראות במערכת — לא הבטחות שיווקיות.',
  benefits: [
    {
      title: 'הדייר מדווח. הפנייה מסודרת.',
      body: 'הודעת וואטסאפ או טופס אחרי QR הופכים לקריאה עם פרטי בניין ודייר — בלי אפליקציה לדייר.',
    },
    {
      title: 'זיכרון תפעולי לכל בניין.',
      body: 'היסטוריית תקלות, ציוד וטיפולים נשארת בבניין — כדי לזהות חוזרות ולהמליץ מי מתאים לטפל בפעם הבאה.',
    },
    {
      title: 'שיוך חכם במקום בזק בתיאומים.',
      body: 'שיוך לעובד או ספק עם כל ההקשר בקריאה — פחות הודעות אבודות ופחות התערבות מנהל בכל פנייה.',
    },
    {
      title: 'הוכחת חיסכון לניהול.',
      body: 'מי טיפל, מתי נסגר ומה חוזר — שקיפות שמציגה שליטה וחוסכת זמן כשמוסיפים בניינים.',
    },
    {
      title: 'מנהלים יותר בניינים ממקום אחד.',
      body: 'אותו לוח לכל הפורטפוליו — צמיחה בלי שכל פנייה חדשה תחזור אליכם לבד.',
    },
  ],
  showcaseTitle: 'מקום אחד לפניות, עובדים ותקלות',
  showcaseLead:
    'לוח ניהול, שיוך לעובדים ומעקב סטטוס — כמו שחברת ניהול צריכה לעבוד יום־יום.',
  shots: [
    {
      src: '/marketing/ops-memory.webp',
      alt: 'מסך BINO עם רשימת קריאות וסטטוסים לבניין',
      caption: 'תור קריאות וסטטוסים לכל בניין',
    },
    {
      src: '/marketing/smart-assign.webp',
      alt: 'מסך שיוך קריאה לעובד ב־BINO',
      caption: 'שיוך עובד או ספק בלחיצה',
    },
    {
      src: '/marketing/savings-proof.webp',
      alt: 'מסך סיכום פעילות ומדדים ב־BINO',
      caption: 'תמונת מצב לניהול — בלי אקסלים',
    },
  ],
  metricsTitle: 'הפלטפורמה במספרים',
  metricsLead: 'מספרים אמיתיים מהפלטפורמה — מצטברים ואנונימיים, בלי מספרים להמחשה.',
  sampleNote: '',
  metrics: placeholderMetrics(PUBLIC_PROOF_LABELS_HE),
  metricsMore: '',
  howTitle: 'מהדיווח ועד סגירה בבניין',
  howLead: 'חמש נקודות — מדייר אחד במסך אחד.',
  steps: [
    {
      title: 'דייר מדווח',
      body: 'וואטסאפ או טופס אחרי QR — בלי אפליקציה לדייר.',
    },
    {
      title: 'הפנייה נקלטת',
      body: 'נפתחת קריאה עם פרטי בניין, דייר ותיאור התקלה.',
    },
    {
      title: 'משויכים לעובד או ספק',
      body: 'המנהל בוחר מי מטפל — בלחיצה, עם כל ההקשר.',
    },
    {
      title: 'העובד מטפל ומעדכן',
      body: 'מעדכון סטטוס, תמונה או הערה מהשטח — בלי טפסים ארוכים.',
    },
    {
      title: 'המנהל רואה הכל',
      body: 'תור עדכני לכל הבניינים — סגירות, פתוחות ומה בדרך.',
    },
  ],
  faqTitle: 'שאלות נפוצות',
  faqLead: 'תשובות קצרות על איך BINO נכנסת ליום־יום של חברת ניהול.',
  faq: [
    {
      q: 'האם דיירים ועובדים צריכים אפליקציה?',
      a: 'דיירים מדווחים בוואטסאפ או בטופס ווב אחרי סריקת QR — בלי התקנה. לעובדים יש ממשק נייד לעדכון סטטוס, צילום וסגירת קריאות.',
    },
    {
      q: 'כמה מסובך לעובדים בשטח?',
      a: 'מקבלים קריאה, רואים את הפרטים, מעדכנים סטטוס וסוגרים עם תמונה או הערה קצרה — בלי טפסים ארוכים או מערכת נפרדת.',
    },
    {
      q: 'איך מתחילים?',
      a: 'אפשר לפתוח חשבון ב־/signup או לתאם הדגמה בוואטסאפ — אחר כך מגדירים בניין או שניים ומחברים וואטסאפ לדיירים. לרוב זה ימים ספורים, לא פרויקט חודשים.',
    },
    {
      q: 'אפשר להתחיל בקטן?',
      a: 'כן — פיילוט על בניין אחד או חלק מהפורטפוליו, ולהרחיב כשמרגישים בנוח.',
    },
    {
      q: 'אפשר לעבוד לצד מערכות קיימות?',
      a: 'כן. BINO מתמקדת בפניות דיירים, קריאות ועובדים בשטח. אפשר להתחיל במקביל לכלים שכבר בשימוש.',
    },
    {
      q: 'למי שייכים הנתונים?',
      a: 'הנתונים שייכים ללקוח (חברת הניהול). הפרדה בין לקוחות, והרשאות לפי משתמשים במערכת.',
    },
  ],
  closingTitle: 'אתם לא צריכים עוד עבודה. אתם צריכים יותר שליטה.',
  footerTagline: 'BINO — ניהול פניות, עובדים ותקלות לחברות ניהול',
  privacy: 'פרטיות',
  terms: 'תקנון',
  contact: 'יצירת קשר',
  guides: 'מדריכים',
  developers: 'מפתחים',
  waDemoText: 'שלום, אני מעוניין/ת בתיאום הדגמה אישית של BINO לניהול בניינים ותקלות',
}

const EN: MarketingCopy = {
  dir: 'ltr',
  lang: 'en',
  brand: 'BINO',
  heroEyebrow: 'For building management and maintenance companies',
  heroVisualLabel: 'Residents, workers, and issues in one place',
  heroBadgeTitle: 'Residents on WhatsApp — you stay in control',
  heroBadgeText: 'Every message becomes a ticket with status, assignment, and follow-up.',
  navLabel: 'Main navigation',
  navProduct: 'The system',
  navImpact: 'Impact',
  navHow: 'How it works',
  proofAria: 'Familiar challenges for management companies',
  painTitle: 'Sound familiar?',
  proofPoints: [
    {
      title: 'Messages from everywhere',
      body: 'WhatsApp, phone, email — it is hard to know what is urgent, who handled it, and what is still open.',
    },
    {
      title: 'Each new building adds load',
      body: 'The portfolio grows but the team does not always — another building should not mean another headache.',
    },
    {
      title: 'Chasing status updates',
      body: 'Instead of running the business, you spend time coordinating, reminding, and hunting for information.',
    },
  ],
  headline: 'More buildings. Fewer headaches.',
  support:
    'BINO helps management and maintenance companies handle resident requests, field workers, and issues in one place — so you can grow without every task landing on your desk.',
  ctaDemo: 'Book a personal demo',
  ctaDemoShort: 'Book a demo',
  ctaProduct: 'See how it works',
  ctaLogin: 'Sign in',
  ctaSignup: 'Create an account',
  ctaSignupShort: 'Sign up',
  midSignupLead: 'Ready to start? Open an account — we guide you through activation.',
  ctaTrust: 'No resident app · Pilot one building · Guided activation',
  langSwitchAria: 'Language',
  langHe: 'עברית',
  langEn: 'English',
  solutionTitle: 'Time to run the business — not chase every issue.',
  audienceLead:
    'BINO builds operational memory per building — learning from ticket history, assignments, and resolution times — with WhatsApp intake residents already use.',
  audienceBody: [
    'Instead of chasing messages and asking who handled what — one board for requests, workers, and issues. Residents report on WhatsApp; you assign with context, track, and close — and show the management company time saved.',
  ],
  benefitsTitle: 'What changes day to day',
  benefitsLead: 'Outcomes you can see in the product — not marketing promises.',
  benefits: [
    {
      title: 'Residents report. Requests stay organized.',
      body: 'WhatsApp or a form after QR becomes a ticket with building and resident context — no resident app.',
    },
    {
      title: 'Operational memory per building.',
      body: 'Ticket, equipment, and treatment history stays with the building — so recurring failures show up and the next assignee is clearer.',
    },
    {
      title: 'Smarter assignment, less chase.',
      body: 'Assign a worker or vendor with full context — fewer lost threads and less manager intervention on every request.',
    },
    {
      title: 'Proof of savings for management.',
      body: 'Who handled it, when it closed, and what repeats — transparency that proves control as you add buildings.',
    },
    {
      title: 'Run more buildings from one place.',
      body: 'The same board for the whole portfolio — growth without every request landing on you alone.',
    },
  ],
  showcaseTitle: 'One hub for requests, workers, and issues',
  showcaseLead:
    'A management board, assignments, and status tracking — built for how management companies work day to day.',
  shots: [
    {
      src: '/marketing/ops-memory.webp',
      alt: 'BINO screen with ticket list and statuses for a building',
      caption: 'Ticket queue and status per building',
    },
    {
      src: '/marketing/smart-assign.webp',
      alt: 'BINO screen assigning a ticket to a worker',
      caption: 'Assign worker or vendor in one click',
    },
    {
      src: '/marketing/savings-proof.webp',
      alt: 'BINO activity summary screen',
      caption: 'Management overview — without spreadsheets',
    },
  ],
  metricsTitle: 'The platform in numbers',
  metricsLead: 'Real platform numbers — aggregated and anonymous, never made-up demos.',
  sampleNote: '',
  metrics: placeholderMetrics(PUBLIC_PROOF_LABELS_EN),
  metricsMore: '',
  howTitle: 'From report to closure per building',
  howLead: 'Five beats — one resident, one screen.',
  steps: [
    {
      title: 'Resident reports',
      body: 'WhatsApp or a form after QR — no resident app install.',
    },
    {
      title: 'Request is captured',
      body: 'A ticket opens with building, resident, and issue details.',
    },
    {
      title: 'Assigned to worker or vendor',
      body: 'Manager picks who handles it — one click, full context.',
    },
    {
      title: 'Worker handles and updates',
      body: 'Status, photo, or note from the field — no long forms.',
    },
    {
      title: 'Manager sees it all',
      body: 'Live queue across buildings — closed, open, and in progress.',
    },
  ],
  faqTitle: 'FAQ',
  faqLead: 'Short answers on how BINO fits a management company’s day to day.',
  faq: [
    {
      q: 'Do residents and workers need an app?',
      a: 'Residents report via WhatsApp or a web form after scanning a QR code — no install. Workers use a simple mobile UI to update status, attach photos, and close tickets.',
    },
    {
      q: 'How complex is it for field workers?',
      a: 'They receive a ticket, see the details, update status, and close with a photo or short note — no long forms or separate system.',
    },
    {
      q: 'How do we get started?',
      a: 'Create an account at /signup or book a WhatsApp demo — then set up one or two buildings and connect WhatsApp for residents. Usually days, not months.',
    },
    {
      q: 'Can we start small?',
      a: 'Yes — pilot on one building or part of the portfolio and expand when you are comfortable.',
    },
    {
      q: 'Can we use BINO alongside existing tools?',
      a: 'Yes. BINO focuses on resident intake, tickets, and field workers. You can start in parallel with tools you already use.',
    },
    {
      q: 'Who owns the data?',
      a: 'Your data belongs to your company. Tenants are isolated, with access controlled per user.',
    },
  ],
  closingTitle: 'You do not need more work. You need more control.',
  footerTagline: 'BINO — requests, workers, and issues for management companies',
  privacy: 'Privacy',
  terms: 'Terms',
  contact: 'Contact',
  guides: 'Guides',
  developers: 'Developers',
  waDemoText: 'Hi — I would like a personal demo of BINO for building and issue management',
}

export const MARKETING_COPY: Record<MarketingLocale, MarketingCopy> = {
  he: HE,
  en: EN,
  fr: MARKETING_COPY_FR,
  es: MARKETING_COPY_ES,
  ru: MARKETING_COPY_RU,
}

/**
 * Sales / demo CTA WhatsApp — independent of LEGAL_PHONE (often an SMS sender id).
 * Override with MARKETING_WA_DEMO_PHONE in Vercel if needed.
 */
export const MARKETING_WA_DEMO_PHONE_DEFAULT = '972548174688'

function resolveMarketingWaDemoPhone(phone?: string): string {
  const fromEnv = (typeof process !== 'undefined' ? process.env.MARKETING_WA_DEMO_PHONE : '')?.trim()
  const raw = (phone || fromEnv || MARKETING_WA_DEMO_PHONE_DEFAULT).replace(/\D/g, '')
  if (!raw) return MARKETING_WA_DEMO_PHONE_DEFAULT

  const normalized = raw.startsWith('00')
    ? raw.slice(2)
    : raw.startsWith('0')
      ? `972${raw.slice(1)}`
      : raw

  return /^\d{10,15}$/.test(normalized) ? normalized : MARKETING_WA_DEMO_PHONE_DEFAULT
}

export function waDemoUrl(locale: MarketingLocale, phone?: string): string {
  const number = resolveMarketingWaDemoPhone(phone)
  return `https://wa.me/${number}?text=${encodeURIComponent(MARKETING_COPY[locale].waDemoText)}`
}