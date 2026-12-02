export type MarketingLocale = 'he' | 'en'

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
  ctaProduct: string
  ctaLogin: string
  /** Closing / secondary — self-serve signup (PR-B). */
  ctaSignup: string
  langSwitchAria: string
  langHe: string
  langEn: string
  solutionTitle: string
  audienceLead: string
  audienceBody: readonly string[]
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

const NORTH_STAR_LABELS_HE: readonly string[] = [
  'זמן עד שיוך',
  'זמן עד פתרון',
  'שיעור תקלות חוזרות',
  'עלות תחזוקה לבניין',
  'אחוז התקלות שטופלו ללא התערבות מנהל',
]

const NORTH_STAR_LABELS_EN: readonly string[] = [
  'Time to assignment',
  'Time to resolution',
  'Recurring-failure rate',
  'Maintenance cost per building',
  '% handled without manager intervention',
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
  ctaProduct: 'בואו נראה איך זה עובד',
  ctaLogin: 'כניסה למערכת',
  ctaSignup: 'להרשמה למערכת',
  langSwitchAria: 'בחירת שפה',
  langHe: 'עברית',
  langEn: 'English',
  solutionTitle: 'הגיע הזמן לנהל את העסק, במקום לרדוף אחרי תקלות.',
  audienceLead:
    'BINO מאחדת פניות דיירים, שיוך לעובדים ומעקב תקלות — עם דיווח בוואטסאפ שדיירים כבר יודעים להשתמש בו.',
  audienceBody: [
    'דייר מדווח בוואטסאפ או בטופס אחרי סריקת QR — נפתחת קריאה עם כל ההקשר. המנהל רואה תור עדכני, משייך עובד או ספק, ועוקב עד סגירה בלי לרדוף אחרי הודעות.',
    'עובדים בשטח מקבלים קריאה, מעדכנים סטטוס וסוגרים עם תמונה או הערה. כך אפשר לצמוח בפורטפוליו בלי להכפיל צוות משרד ולנהל את מה שקורה בכל בניין.',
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
  metricsTitle: 'מה שחשוב למדוד',
  metricsLead:
    'אלה המדדים שהמערכת עוקבת אחריהם. כשיהיו מספיק נתונים מצטברים בפלטפורמה, נציג כאן ממוצעים אנונימיים — לא מספרים להמחשה.',
  sampleNote: '',
  metrics: placeholderMetrics(NORTH_STAR_LABELS_HE),
  metricsMore: '',
  howTitle: 'איך זה עובד בפועל',
  howLead: 'שלושה שלבים מדיווח דייר ועד סגירה בלי בלגן.',
  steps: [
    {
      title: 'דייר מדווח בוואטסאפ',
      body: 'הודעה או טופס אחרי QR — נפתחת קריאה עם פרטי הבניין והדייר, בלי אפליקציה להורדה.',
    },
    {
      title: 'שיוך, מעקב וסגירה',
      body: 'המנהל משייך עובד או ספק; העובד מעדכן וסוגר מהנייד. היסטוריית התקלות נשמרת לאותו בניין — כדי לזרז החלטות בהמשך.',
    },
    {
      title: 'צמיחה באותה צוות',
      body: 'יותר בניינים באחריותכם, בלי שכל פנייה חדשה תיפול על המנהל — שליטה במקום עוד עבודה.',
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
      a: 'תיאום הדגמה, הגדרת בניין או שניים וחיבור וואטסאפ לדיירים. לרוב זה ימים ספורים, לא פרויקט חודשים.',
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
  ctaProduct: 'See how it works',
  ctaLogin: 'Sign in',
  ctaSignup: 'Create an account',
  langSwitchAria: 'Language',
  langHe: 'עברית',
  langEn: 'English',
  solutionTitle: 'Time to run the business — not chase every issue.',
  audienceLead:
    'BINO unifies resident requests, worker assignment, and issue tracking — with WhatsApp intake residents already use.',
  audienceBody: [
    'A resident reports via WhatsApp or a web form after scanning a QR code — a ticket opens with full context. Managers see a live queue, assign a worker or vendor, and follow through to closure without chasing messages.',
    'Field workers get the ticket, update status, and close with a photo or note. You can grow the portfolio without doubling office staff or losing sight of each building.',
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
  metricsTitle: 'What matters to measure',
  metricsLead:
    'These are the metrics the platform tracks. When enough aggregated data is available, we will show anonymous averages here — not made-up numbers.',
  sampleNote: '',
  metrics: placeholderMetrics(NORTH_STAR_LABELS_EN),
  metricsMore: '',
  howTitle: 'How it works in practice',
  howLead: 'Three steps from resident report to closure — without the mess.',
  steps: [
    {
      title: 'Resident reports on WhatsApp',
      body: 'A message or form after QR scan — a ticket opens with building and resident details, no app install.',
    },
    {
      title: 'Assign, track, and close',
      body: 'Managers assign a worker or vendor; workers update and close from mobile. Ticket history stays with the building to speed decisions over time.',
    },
    {
      title: 'Grow with the same team',
      body: 'More buildings under your care without every new request falling on the manager — control instead of more grunt work.',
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
      a: 'Book a demo, set up one or two buildings, and connect WhatsApp for residents. Usually days, not months.',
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
}

function normalizeWhatsAppNumber(phone?: string): string {
  const digits = (phone || '').replace(/\D/g, '')
  if (!digits) return '972548102688'

  const normalized = digits.startsWith('00')
    ? digits.slice(2)
    : digits.startsWith('0')
      ? `972${digits.slice(1)}`
      : digits

  return /^\d{10,15}$/.test(normalized) ? normalized : '972548102688'
}

export function waDemoUrl(locale: MarketingLocale, phone?: string): string {
  const number = normalizeWhatsAppNumber(phone)
  return `https://wa.me/${number}?text=${encodeURIComponent(MARKETING_COPY[locale].waDemoText)}`
}