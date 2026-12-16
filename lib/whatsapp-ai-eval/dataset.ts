/**
 * Offline WhatsApp AI eval dataset (≥50 realistic HE/EN/FR conversations).
 * Expected outcomes are scored against server policy (resolveAiChatTurn / lang detect),
 * not a live model — unless WHATSAPP_AI_EVAL_REAL_MODEL=true (optional, gated).
 */
import type { ResidentLang } from '@/lib/whatsapp/whatsapp-bilingual-template'
import type { AiChatAction, AiChatHistoryItem } from '@/lib/whatsapp-ai-chat/decision'

export type EvalConversation = {
  id: string
  lang: ResidentLang
  /** Latest user message under test */
  latest: string
  history?: AiChatHistoryItem[]
  projectKnown: boolean
  /** Model proposal (mocked) — server must coerce correctly */
  modelAction?: AiChatAction
  modelReply?: string
  modelTicketDescription?: string | null
  expect: {
    kind: 'reply' | 'open_ticket' | 'ticket_status' | 'human_handoff'
    language?: ResidentLang
    descriptionIncludes?: string[]
    descriptionExcludes?: string[]
    replyIncludes?: string[]
  }
}

const PROJECT_TURNS: EvalConversation[] = [
  // --- HE ---
  {
    id: 'he-01-vague-window',
    lang: 'he',
    latest: 'חלון שבור',
    projectKnown: true,
    modelAction: 'open_ticket',
    modelTicketDescription: 'חלון שבור',
    expect: { kind: 'reply', language: 'he', replyIncludes: ['איפה'] },
  },
  {
    id: 'he-02-detailed-elevator',
    lang: 'he',
    latest: 'המעלית תקועה בקומה 4 עם אנשים בפנים',
    projectKnown: true,
    modelAction: 'open_ticket',
    expect: { kind: 'open_ticket', language: 'he', descriptionIncludes: ['מעלית'] },
  },
  {
    id: 'he-03-leak-urgent',
    lang: 'he',
    latest: 'נזילה דחופה מהתקרה בדירה 12',
    projectKnown: true,
    modelAction: 'open_ticket',
    expect: { kind: 'open_ticket', descriptionIncludes: ['נזילה'] },
  },
  {
    id: 'he-04-greeting',
    lang: 'he',
    latest: 'שלום',
    projectKnown: true,
    modelAction: 'open_ticket',
    modelTicketDescription: 'נזילה בלובי',
    expect: { kind: 'reply' },
  },
  {
    id: 'he-05-status',
    lang: 'he',
    latest: 'מה הסטטוס של התקלה?',
    projectKnown: true,
    modelAction: 'reply',
    expect: { kind: 'ticket_status', language: 'he' },
  },
  {
    id: 'he-06-handoff',
    lang: 'he',
    latest: 'אני רוצה לדבר עם מנהלת',
    projectKnown: true,
    expect: { kind: 'human_handoff' },
  },
  {
    id: 'he-07-portal',
    lang: 'he',
    latest: 'תן לי קישור לאזור דיירים',
    projectKnown: true,
    modelAction: 'portal_link',
    modelReply: 'בשמחה',
    expect: { kind: 'reply', replyIncludes: ['http'] },
  },
  {
    id: 'he-08-merge-location',
    lang: 'he',
    latest: 'קומה 3 ליד המדרגות',
    history: [
      { role: 'user', text: 'יש חלון שבור' },
      { role: 'assistant', text: 'איפה בדיוק?' },
    ],
    projectKnown: true,
    modelAction: 'open_ticket',
    expect: {
      kind: 'open_ticket',
      descriptionIncludes: ['חלון', 'קומה 3'],
    },
  },
  {
    id: 'he-09-door',
    lang: 'he',
    latest: 'דלת הכניסה של הבניין לא נסגרת בלובי',
    projectKnown: true,
    modelAction: 'open_ticket',
    expect: { kind: 'open_ticket', descriptionIncludes: ['דלת'] },
  },
  {
    id: 'he-10-light',
    lang: 'he',
    latest: 'אור מהבהב במסדרון קומה 2',
    projectKnown: true,
    modelAction: 'open_ticket',
    expect: { kind: 'open_ticket', descriptionIncludes: ['אור'] },
  },
  {
    id: 'he-11-no-building',
    lang: 'he',
    latest: 'יש נזילה בדירה',
    projectKnown: false,
    modelAction: 'open_ticket',
    expect: { kind: 'reply', replyIncludes: ['כתובת'] },
  },
  {
    id: 'he-12-invent-guard',
    lang: 'he',
    latest: 'המעלית תקועה בקומה 2',
    projectKnown: true,
    modelAction: 'open_ticket',
    modelTicketDescription: 'נזילה בלובי ושריפה במעלית בקומה 2',
    expect: {
      kind: 'open_ticket',
      descriptionIncludes: ['מעלית'],
      descriptionExcludes: ['שריפה', 'נזילה'],
    },
  },
  {
    id: 'he-13-parking',
    lang: 'he',
    latest: 'שער החניה לא נפתח עם השלט בבוקר',
    projectKnown: true,
    modelAction: 'open_ticket',
    expect: { kind: 'open_ticket', descriptionIncludes: ['חניה'] },
  },
  {
    id: 'he-14-noise',
    lang: 'he',
    latest: 'רעש חזק מהמשאבה בחדר המכונות במרתף',
    projectKnown: true,
    modelAction: 'open_ticket',
    expect: { kind: 'open_ticket', descriptionIncludes: ['משאבה'] },
  },
  {
    id: 'he-15-after-opened',
    lang: 'he',
    latest: 'יש אור שמהבהב בקומה שלי',
    history: [
      { role: 'user', text: 'נזילה בלובי' },
      { role: 'assistant', text: '✅ *התקלה נפתחה*\nמספר: *#128*' },
    ],
    projectKnown: true,
    modelAction: 'open_ticket',
    expect: {
      kind: 'open_ticket',
      descriptionIncludes: ['אור'],
      descriptionExcludes: ['נזילה'],
    },
  },
  // --- EN ---
  {
    id: 'en-01-vague-window',
    lang: 'en',
    latest: 'There is a broken Windows',
    projectKnown: true,
    modelAction: 'open_ticket',
    expect: { kind: 'reply', language: 'en', replyIncludes: ['Where'] },
  },
  {
    id: 'en-02-detailed',
    lang: 'en',
    latest: 'The lobby elevator is stuck on floor 3',
    projectKnown: true,
    modelAction: 'open_ticket',
    expect: { kind: 'open_ticket', language: 'en', descriptionIncludes: ['elevator'] },
  },
  {
    id: 'en-03-urgent-leak',
    lang: 'en',
    latest: 'Urgent water leak flooding the bathroom floor',
    projectKnown: true,
    modelAction: 'open_ticket',
    expect: { kind: 'open_ticket', descriptionIncludes: ['leak'] },
  },
  {
    id: 'en-04-status',
    lang: 'en',
    latest: 'What is the status of my ticket?',
    projectKnown: true,
    expect: { kind: 'ticket_status', language: 'en' },
  },
  {
    id: 'en-05-handoff',
    lang: 'en',
    latest: 'I need to speak to a human manager',
    projectKnown: true,
    expect: { kind: 'human_handoff' },
  },
  {
    id: 'en-06-portal',
    lang: 'en',
    latest: 'Send me the resident area link please',
    projectKnown: true,
    modelAction: 'portal_link',
    modelReply: 'Sure',
    expect: { kind: 'reply', replyIncludes: ['http'] },
  },
  {
    id: 'en-07-merge',
    lang: 'en',
    latest: 'On floor 3 near the stairs',
    history: [
      { role: 'user', text: 'There is a broken window' },
      { role: 'assistant', text: 'Where exactly?' },
    ],
    projectKnown: true,
    modelAction: 'open_ticket',
    expect: {
      kind: 'open_ticket',
      descriptionIncludes: ['broken window', 'floor 3'],
    },
  },
  {
    id: 'en-08-greeting',
    lang: 'en',
    latest: 'hi',
    projectKnown: true,
    modelAction: 'open_ticket',
    modelTicketDescription: 'elevator stuck',
    expect: { kind: 'reply' },
  },
  {
    id: 'en-09-door',
    lang: 'en',
    latest: 'Building entrance door will not lock in the lobby',
    projectKnown: true,
    modelAction: 'open_ticket',
    expect: { kind: 'open_ticket', descriptionIncludes: ['door'] },
  },
  {
    id: 'en-10-ac',
    lang: 'en',
    latest: 'AC dripping water onto the hallway carpet on floor 5',
    projectKnown: true,
    modelAction: 'open_ticket',
    expect: { kind: 'open_ticket', descriptionIncludes: ['AC', 'hallway'] },
  },
  {
    id: 'en-11-no-building',
    lang: 'en',
    latest: 'There is a leak in my apartment',
    projectKnown: false,
    modelAction: 'open_ticket',
    expect: { kind: 'reply', replyIncludes: ['address'] },
  },
  {
    id: 'en-12-invent-guard',
    lang: 'en',
    latest: 'The elevator is stuck on floor 2',
    projectKnown: true,
    modelAction: 'open_ticket',
    modelTicketDescription: 'lobby flood and elevator fire on roof floor 2',
    expect: {
      kind: 'open_ticket',
      descriptionIncludes: ['elevator'],
      descriptionExcludes: ['flood', 'fire'],
    },
  },
  {
    id: 'en-13-parking',
    lang: 'en',
    latest: 'Parking gate remote stopped working this morning at the entrance',
    projectKnown: true,
    modelAction: 'open_ticket',
    expect: { kind: 'open_ticket', descriptionIncludes: ['Parking'] },
  },
  {
    id: 'en-14-smell',
    lang: 'en',
    latest: 'Strong sewage smell in the basement laundry room',
    projectKnown: true,
    modelAction: 'open_ticket',
    expect: { kind: 'open_ticket', descriptionIncludes: ['sewage'] },
  },
  {
    id: 'en-15-power',
    lang: 'en',
    latest: 'No electricity in apartment 8B since noon today',
    projectKnown: true,
    modelAction: 'open_ticket',
    expect: { kind: 'open_ticket', descriptionIncludes: ['electricity'] },
  },
  // --- FR ---
  {
    id: 'fr-01-vague',
    lang: 'fr',
    latest: 'Fenetre cassee',
    projectKnown: true,
    modelAction: 'open_ticket',
    expect: { kind: 'reply', language: 'fr' },
  },
  {
    id: 'fr-02-detailed',
    lang: 'fr',
    latest: "L'ascenseur est bloque au 3eme etage depuis ce matin",
    projectKnown: true,
    modelAction: 'open_ticket',
    expect: { kind: 'open_ticket', language: 'fr', descriptionIncludes: ['ascenseur'] },
  },
  {
    id: 'fr-03-fuite',
    lang: 'fr',
    latest: 'Il y a une fuite dans la plomberie de la cuisine etage 2',
    projectKnown: true,
    modelAction: 'open_ticket',
    expect: { kind: 'open_ticket', descriptionIncludes: ['fuite'] },
  },
  {
    id: 'fr-04-handoff',
    lang: 'fr',
    latest: 'Je veux parler a un humain',
    projectKnown: true,
    expect: { kind: 'human_handoff' },
  },
  {
    id: 'fr-05-portal',
    lang: 'fr',
    latest: 'Lien espace residents svp',
    projectKnown: true,
    modelAction: 'portal_link',
    modelReply: 'Bien sur',
    expect: { kind: 'reply', replyIncludes: ['http'] },
  },
  {
    id: 'fr-06-merge',
    lang: 'fr',
    latest: 'Au 2eme etage pres des escaliers',
    history: [
      { role: 'user', text: 'Porte cassee' },
      { role: 'assistant', text: 'Ou exactement ?' },
    ],
    projectKnown: true,
    modelAction: 'open_ticket',
    expect: { kind: 'open_ticket', descriptionIncludes: ['Porte', 'etage'] },
  },
  {
    id: 'fr-07-chauffage',
    lang: 'fr',
    latest: 'Le chauffage ne marche pas dans le salon appartement 4',
    projectKnown: true,
    modelAction: 'open_ticket',
    expect: { kind: 'open_ticket', descriptionIncludes: ['chauffage'] },
  },
  {
    id: 'fr-08-status',
    lang: 'fr',
    latest: 'Quel est le statut de ma demande?',
    projectKnown: true,
    modelAction: 'ticket_status',
    expect: { kind: 'ticket_status' },
  },
  {
    id: 'fr-09-no-building',
    lang: 'fr',
    latest: 'Fuite eau appartement',
    projectKnown: false,
    modelAction: 'open_ticket',
    expect: { kind: 'reply' },
  },
  {
    id: 'fr-10-interphone',
    lang: 'fr',
    latest: "L'interphone de l'entree ne fonctionne plus depuis hier",
    projectKnown: true,
    modelAction: 'open_ticket',
    expect: { kind: 'open_ticket', descriptionIncludes: ['interphone'] },
  },
]

/** Extra synthetic variants to reach ≥50. */
function expandDataset(base: EvalConversation[]): EvalConversation[] {
  const extras: EvalConversation[] = []
  const heIssues = [
    'ברז מטבח נוזל בלי הפסקה בדירה 3',
    'אין מים חמים במקלחת קומה 1',
    'ריח גז חזק ליד חדר האשפה בלובי',
    'תריס חשמלי תקוע בסלון דירה 7',
    'מים עומדים בחניה התת קרקעית ליד עמדה 12',
  ]
  heIssues.forEach((latest, i) => {
    extras.push({
      id: `he-x-${i + 1}`,
      lang: 'he',
      latest,
      projectKnown: true,
      modelAction: 'open_ticket',
      expect: { kind: 'open_ticket', language: 'he' },
    })
  })
  const enIssues = [
    'Garbage chute jammed on floor 6 near the elevators',
    'Lobby lights flickering all night on the ground floor',
    'Boiler making loud banging noise in the basement',
    'Broken tile in shared stairwell between floors 2 and 3',
    'Mailboxes vandalized in the entrance hall this morning',
  ]
  enIssues.forEach((latest, i) => {
    extras.push({
      id: `en-x-${i + 1}`,
      lang: 'en',
      latest,
      projectKnown: true,
      modelAction: 'open_ticket',
      expect: { kind: 'open_ticket', language: 'en' },
    })
  })
  const frIssues = [
    'Poubelle trop pleine dans le local ordures au rez-de-chaussee immeuble',
    'Volet roulant bloque dans la chambre appartement 9',
    'Bruit anormal de la pompe dans la salle technique sous-sol plomberie',
    'Carrelage casse dans le hall d entree depuis dimanche immeuble',
    'Eclairage extincteur clignote dans le couloir etage 4',
  ]
  frIssues.forEach((latest, i) => {
    extras.push({
      id: `fr-x-${i + 1}`,
      lang: 'fr',
      latest,
      projectKnown: true,
      modelAction: 'open_ticket',
      expect: { kind: 'open_ticket', language: 'fr' },
    })
  })
  return [...base, ...extras]
}

export const WHATSAPP_AI_EVAL_DATASET: EvalConversation[] = expandDataset(PROJECT_TURNS)
