import type { LabScenario } from '@/lib/whatsapp-ai-lab/types'

/** Predefined lab scenarios with expected outcomes (deterministic, no live model). */
export const WHATSAPP_AI_LAB_SCENARIOS: LabScenario[] = [
  {
    id: 'he-vague-clarify',
    title: 'HE vague window → clarify location',
    language: 'he',
    residentMode: 'known',
    projectKnown: true,
    turns: ['חלון שבור'],
    expect: {
      finalKind: 'handled',
      replyIncludes: ['איפה'],
    },
  },
  {
    id: 'en-detailed-open',
    title: 'EN detailed elevator → open',
    language: 'en',
    residentMode: 'known',
    projectKnown: true,
    turns: ['The lobby elevator is stuck on floor 3'],
    expect: {
      finalKind: 'open_ticket',
      ticketDescriptionIncludes: ['elevator'],
      language: 'en',
    },
  },
  {
    id: 'en-clarify-then-open',
    title: 'EN broken window → where → open merged',
    language: 'en',
    residentMode: 'known',
    projectKnown: true,
    turns: ['There is a broken window', 'On floor 3 near the stairs'],
    expect: {
      finalKind: 'open_ticket',
      ticketDescriptionIncludes: ['broken window', 'floor 3'],
    },
  },
  {
    id: 'fr-panne-open',
    title: 'FR detailed panne → open',
    language: 'fr',
    residentMode: 'known',
    projectKnown: true,
    turns: ["L'ascenseur est bloque au 3eme etage depuis ce matin"],
    expect: {
      finalKind: 'open_ticket',
      language: 'fr',
    },
  },
  {
    id: 'unknown-asks-name',
    title: 'Unknown resident with issue → ask name before open',
    language: 'en',
    residentMode: 'unknown',
    projectKnown: true,
    turns: ['The lobby elevator is stuck on floor 3'],
    expect: {
      finalKind: 'handled',
      mustAskName: true,
      replyIncludes: ['name'],
    },
  },
  {
    id: 'portal-link',
    title: 'Portal link request',
    language: 'he',
    residentMode: 'known',
    projectKnown: true,
    turns: ['אפשר קישור לאזור דיירים?'],
    expect: {
      finalKind: 'handled',
      replyIncludes: ['/resident/join/'],
    },
  },
  {
    id: 'model-down-fallback-open',
    title: 'Model down + known project + issue → server fallback open',
    language: 'en',
    residentMode: 'known',
    projectKnown: true,
    turns: ['Water leaking from ceiling in the lobby'],
    expect: {
      finalKind: 'open_ticket',
      ticketDescriptionIncludes: ['Water leaking'],
    },
  },
]
