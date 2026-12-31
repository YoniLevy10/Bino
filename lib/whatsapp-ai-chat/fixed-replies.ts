/**
 * Fixed decisions for a closed list of greetings and thanks.
 * The result still goes through resolveAiChatTurn. Anything else returns null
 * and takes the model path.
 */
import type { ResidentLang } from '@/lib/whatsapp/whatsapp-bilingual-template'
import { isGreetingSmallTalk } from '@/lib/whatsapp/whatsapp-intent'
import { isControlInput } from '@/lib/whatsapp-webhook/inbound-safety-gate'
import {
  needIssueReply,
  resolveAiChatTurn,
  type AiChatDecision,
  type AiChatHistoryItem,
} from '@/lib/whatsapp-ai-chat/decision'

type Kind = 'greet' | 'thanks'
const LIST = new Map<string, { kind: Kind; lang: ResidentLang }>()
const add = (kind: Kind, lang: ResidentLang, ...words: string[]) => words.forEach((w) => LIST.set(w, { kind, lang }))
add('greet', 'he', 'שלום', 'היי', 'הי', 'בוקר טוב', 'ערב טוב')
add('greet', 'en', 'hi', 'hello', 'hey')
add('greet', 'fr', 'bonjour', 'salut', 'coucou')
add('greet', 'es', 'hola', 'buenos dias', 'buenas tardes')
add('greet', 'ru', 'привет', 'здравствуйте', 'добрый день')
add('thanks', 'he', 'תודה', 'תודה רבה')
add('thanks', 'en', 'thanks', 'thank you')
add('thanks', 'fr', 'merci')
add('thanks', 'es', 'gracias')
add('thanks', 'ru', 'спасибо')

const HELLO: Record<ResidentLang, string> = { he: 'שלום!', en: 'Hello!', fr: 'Bonjour !', es: '¡Hola!', ru: 'Здравствуйте!' }
const HELP: Record<ResidentLang, string> = {
  he: 'איך אפשר לעזור? אפשר לתאר תקלה בשטחים המשותפים או לבקש את הקישור לאזור הדיירים.',
  en: 'How can I help? You can describe a problem in a shared area or ask for the resident-area link.',
  fr: 'Comment puis-je aider ? Vous pouvez décrire une panne dans les parties communes ou demander le lien résidents.',
  es: '¿En qué puedo ayudar? Puede describir un problema en una zona común o pedir el enlace del área de residentes.',
  ru: 'Чем могу помочь? Опишите проблему в местах общего пользования или запросите ссылку на кабинет жильца.',
}
const WELCOME: Record<ResidentLang, string> = {
  he: 'בשמחה! אם צריך משהו נוסף, אפשר לכתוב כאן.',
  en: "You're welcome! If you need anything else, just write here.",
  fr: 'Avec plaisir ! Si vous avez besoin d’autre chose, écrivez ici.',
  es: '¡De nada! Si necesita algo más, escríbalo aquí.',
  ru: 'Пожалуйста! Если нужно что-то ещё, напишите сюда.',
}

function lookup(text: string) {
  const t = text.trim()
  if (!isControlInput(t) || !isGreetingSmallTalk(t)) return undefined
  return LIST.get(t.toLowerCase().replace(/^¡/, '').replace(/[!.]+$/, '').replace(/\s+/g, ' ').trim())
}

function copy(kind: Kind, lang: ResidentLang, project: { name: string } | null): string {
  if (kind === 'thanks') return WELCOME[lang]
  if (!project) return `${HELLO[lang]} ${HELP[lang]}`
  // The stock French copy trips the outbound claim filter.
  const ask = lang === 'fr'
    ? `Immeuble : ${project.name}. Décrivez brièvement le problème et son emplacement.`
    : needIssueReply(lang, project.name)
  return `${HELLO[lang]} ${ask}`
}

export function fixedSmallTalkDecision(input: {
  text: string
  history: AiChatHistoryItem[]
  project: { id: string; name: string } | null
  portalUrl: string | null
}): AiChatDecision | null {
  const hit = lookup(input.text)
  if (!hit) return null
  // Any other recent exchange may be an open clarification: let the model see it.
  const langs: ResidentLang[] = ['he', 'en', 'fr', 'es', 'ru']
  const ours = new Set(langs.flatMap((l) => [copy('greet', l, input.project), copy('thanks', l, input.project)]))
  if (!input.history.every((h) => (h.role === 'user' ? Boolean(lookup(h.text)) : ours.has(h.text)))) return null

  const decision: AiChatDecision = {
    reply: copy(hit.kind, hit.lang, input.project),
    language: hit.lang,
    action: 'reply',
    ticket_description: null,
    search_query: null,
  }
  const turn = resolveAiChatTurn({
    decision, latestUserText: input.text, project: input.project, portalUrl: input.portalUrl, history: input.history,
  })
  return turn.kind === 'reply' && turn.text === decision.reply ? decision : null
}
