import { esRuFault } from '@/lib/whatsapp/whatsapp-es-ru'
/**
 * Common-area scope for resident WhatsApp maintenance requests.
 * Private apartment requests are declined unless building management policy
 * explicitly covers them.
 */
import type { ResidentLang } from '@/lib/whatsapp/whatsapp-bilingual-template'
import { normalizeScopeText } from '@/lib/whatsapp/whatsapp-emergency'

export type MaintenanceScope = 'common' | 'private' | 'unspecified'

const B = '(?<![\\p{L}\\p{N}])'
const E = '(?![\\p{L}\\p{N}])'
const he = (body: string) => `${B}[ובלמשהכ]{0,3}(?:${body})${E}`
const lat = (body: string) => `${B}(?:${body})${E}`
const re = (...parts: string[]) => new RegExp(parts.join('|'), 'u')
const reG = (...parts: string[]) => new RegExp(parts.join('|'), 'gu')

/**
 * Policy values that explicitly cover private apartment maintenance.
 * The only stored values today (midrag_search, contact_only, disabled) do not,
 * so this list is empty until the owner approves such a policy.
 */
const PRIVATE_COVERAGE_POLICIES: ReadonlySet<string> = new Set<string>()

export function policyCoversPrivateMaintenance(policy: string | null | undefined): boolean {
  return typeof policy === 'string' && PRIVATE_COVERAGE_POLICIES.has(policy)
}

/** Apartment mentioned as a landmark or as the reporter's identity. */
const APARTMENT_AS_REFERENCE = reG(
  lat('(?:cerca de|junto a|frente a|delante de|fuera de|al lado de) (?:mi |la puerta de mi |el )?(?:apartamento|departamento)(?: \\d+)?|(?:vivo|vivimos|soy) (?:en el |del )(?:apartamento|departamento)(?: \\d+)?|(?:возле|около|рядом с|напротив|у двери|перед|у) (?:моеи |нашеи )?квартир\\p{L}*(?: \\d+)?|(?:живу|живем|я) (?:в|из) квартир\\p{L}*(?: \\d+)?'),
  `${B}(?:ליד|מול|מחוץ\\s+ל|לפני|אחרי|בין|סמוך\\s+ל|בסמוך\\s+ל|קרוב\\s+ל|מחוץ)\\s*(?:(?:ה)?דלת\\s+(?:של\\s+)?)?(?:ה)?(?:דירה|דירת)(?:\\s+(?:שלי|שלנו|של\\s+(?:ה)?\\S+))?(?:\\s*\\d+[א-ת]?)?`,
  `${B}(?:אני|אנחנו|זו|זה|כאן|מדבר|מדברת)?\\s*(?:גר|גרה|גרים|מתגורר|מתגוררת|מתגוררים)\\s+ב(?:דירה|דירת)(?:\\s*\\d+[א-ת]?)?`,
  `${B}מ(?:דירה|דירת)\\s*\\d+[א-ת]?`,
    lat('(?:near|next to|outside|outside of|in front of|opposite|across from|beside|between|close to|from)\\s+(?:my\\s+|our\\s+|the\\s+)?(?:apartment|apt|(?:my|our|the|in) flat|unit|door)(?:\\s*#?\\s*\\d+\\w?)?'),
  lat('(?:i|we)\\s+(?:live|reside|stay)\\s+in\\s+(?:apartment|apt|(?:my|our|the|in) flat|unit)(?:\\s*#?\\s*\\d+\\w?)?'),
  lat('(?:this is|i am|i\'m)\\s+(?:\\w+\\s+)?(?:in|from)\\s+(?:apartment|apt|(?:my|our|the|in) flat|unit)\\s*#?\\s*\\d+\\w?'),
  lat('(?:pres de|a cote de|devant|en face de|en face|hors de|a l\'exterieur de|depuis)\\s+(?:l\'\\s*|mon\\s+|notre\\s+)?(?:appartement|appart|porte)(?:\\s*\\d+\\w?)?'),
  lat('(?:j\'habite|nous habitons|j habite)\\s+(?:a\\s+|dans\\s+|au\\s+)?(?:l\'\\s*)?(?:appartement|appart)(?:\\s*\\d+\\w?)?')
)

/**
 * Hebrew shared infrastructure, independent of grammar. Text is folded
 * (final letters, doubled ו/י, common spelling variants) and each word of a
 * phrase may carry prefixes, the definite article, and gender/number endings.
 */
const HE_FINALS: Record<string, string> = { ך: 'כ', ם: 'מ', ן: 'נ', ף: 'פ', ץ: 'צ' }
function foldHebrew(text: string): string {
  return text
    .replace(/[ךםןףץ]/g, (c) => HE_FINALS[c])
    .replace(/וו/g, 'ו')
    .replace(/יי/g, 'י')
    .replace(/צינור/g, 'צנור')
    .replace(/צינרת/g, 'צנרת')
    .replace(/[,.;:!?()]/g, ' ')
    .replace(/\s+/g, ' ')
}
const HP = `${B}[ובלמשהכ]{0,3}`

// Inflection endings on folded text.
const M = '(?:|ימ|ות|י|ו|ה|נו)' // masculine noun
const F = '(?:ה|ת|ות|תו|תה|תנו)' // feminine noun

const HE_PLACES = [
  'לובי', `מעל(?:ית|יות)`, `מסדרונ${M}`, 'מדרגות', `חניונ${M}`, `חני${F}`, 'גג(?:|ות)',
  `גינ${F}`, `חצר(?:|ות)`, 'אינטרקומ(?:|ימ)', 'אינטרקמ', `שער${M}`, `מרתפ${M}`, `מקלט${M}`, 'ממ"ק', 'ממק',
  'אשפה', 'מצנח(?:|ימ)', 'פחימ', 'פחי', `משאב${F}`, `קולטנ${M}`, `מרזב${M}`, `חזית(?:|ות)`, `בריכ${F}`,
  `גנרטור${M}`, `מבוא${F}`, 'מבחוצ', 'מחוצ לדירה', 'מחוצ לדירת', 'מחוצ לבית',
  'משותפ(?:|ת|ימ|ות)', 'ציבורי(?:|ת|מ|ות)', 'צבורי(?:|ת|מ|ות)',
]

const SUPPLY = [
  `צנור${M}`, 'צנרת', 'צנרות', 'קו(?:|ימ|י)', `ביוב${M}`, `ניקוז${M}`, `תעל${F}`, 'מערכת', 'מערכות',
  `כבל${M}`, `הזנ${F}`, 'תשתית', 'תשתיות', `בור(?:|ות)`, `מאגר${M}`, `פיר${M}`,
].join('|')
const FIXTURE = [
  `דלת(?:|ות)`, `כניס${F}`, `ארונ${M}`, 'לוח(?:|ות)', `שעונ${M}`, `מונ${F}`, `ברז${M}`, `מגופ${M}`, `שיבר${M}`,
  `דוד${M}`, 'חימומ', 'מיזוג', 'אורור', `עמוד${M}`, `מיכל${M}`, `מכל${M}`, `שביל${M}`,
].join('|')
const QUALIFIER = '(?:ה?(?:מימ|מי|ביוב|גז|חשמל|ניקוז|חימומ|תקשורת|שופכינ|דלוחימ|דלוחינ|כניסה|הסקה|מיזוג|אורור|אספקה|אספקת|גשמ|גשמימ)|של)'
const ADJ_END = '(?:י|ית|ימ|יות)'
const BUILDING = '(?:בנינ|בנינימ|בית משותפ|מבנה|מגדל|ועד|מתחמ)'
const OWNED_INFRA = `(?:${SUPPLY}|${FIXTURE}|חשמל|מימ|גז|תקשורת|מעטפת|איטומ|קיר|קירות|תאור${F}|מתקנ(?:|י|ימ)|שעונ(?:|י))`

const NOT_OWN = '(?!\\s+(?:של\\s+ה?(?:דירה|דירת|מטבח|אמבטיה|מקלחת)|שלי|פרט))'

const HE_COMMON = re(
  `${HP}(?:${HE_PLACES.join('|')})${E}`,
  // "הצינור הראשי", "צנרת המים המרכזית", "הקווים הראשיים"
  `${HP}(?:${SUPPLY})(?:\\s+${QUALIFIER}){0,3}\\s+ה?(?:ראש|מרכז|כלל|אנכ|חיצונ|בנינ)${ADJ_END}${E}${NOT_OWN}`,
  `${HP}(?:${FIXTURE})(?:\\s+${QUALIFIER}){0,3}\\s+ה?(?:ראש|מרכז|כלל|בנינ)${ADJ_END}${E}${NOT_OWN}`,
  `${HP}קיר(?:|ות)\\s+ה?חיצונ${ADJ_END}${E}`,
  // "הצנרת של הבניין", "מערכת המים של כל הבניין", "צנרת הבניין"
  `${HP}${OWNED_INFRA}(?:\\s+${QUALIFIER}){0,3}\\s+(?:של\\s+)?(?:כל\\s+)?ה?${BUILDING}${E}`,
  `${HP}(?:חדר|חדרי|חדרימ)\\s+(?:של\\s+)?ה?(?:מכונות|משאבות|חשמל|תקשורת|דירימ|עגלות|אופנימ|זבל|כושר|גז|מונימ|דודימ)${E}`,
  `${HP}(?:תיב(?:ה|ת|ות)\\s+ה?(?:דואר|דאר)|מועדונ\\s+ה?דירימ|מערכת\\s+ה?סולארית|מערכת\\s+ה?סולרית|קיר(?:|ות)\\s+ה?חוצ|מעטפת\\s+ה?בנינ)${E}`,
  `${HP}כל\\s+ה?(?:בנינ|בנינימ|קומה|קומות|דירות|דירימ|שכנימ|אגפ|טור|כניסה|מתחמ)${E}`,
  `${HP}(?:כמה|מספר|שתי|שלוש|ארבע|הרבה|עוד|יתר|שאר|רוב)\\s+ה?דירות${E}`,
  `${HP}(?:דירות|שכנימ|דירימ)\\s+(?:נוספ|אחר)(?:ות|ימ)${E}`,
  `${HP}גמ\\s+(?:אצל\\s+|ל|את\\s+)?ה?(?:שכנימ|שכנ|שכנה)${E}`,
  `${HP}(?:שכנימ|שכנ|שכנה)\\s+גמ${E}`,
  `${HP}(?:כניס(?:ה|ת)|דלת(?:\\s+ה?כניסה)?)\\s+(?:של\\s+)?[לה]?ה?${BUILDING}${E}`,
  // Cause attributed to the building itself: "מגיע מהבניין", "באחריות הבניין"
  `${HP}(?:באחריות|אחריות|בבעלות|שייכ(?:|ת))\\s+(?:של\\s+|ל)?ה?${BUILDING}${E}`
)

const COMMON = re(
  lat('vestibulo|ascensor\\p{L}*|elevador\\p{L}*|pasillo|escalera\\p{L}*|estacionamiento|aparcamiento|garaje|azotea|tejado|jardin|patio|zona comun|zonas comunes|areas? comun\\p{L}*|interfono|portero automatico|porton|sotano|basura|buzon\\p{L}*|bomba de agua|tuberia principal|fachada|piscina|todo el edificio|todos los (?:apartamentos|vecinos|pisos)|(?:entrada|puerta) del edificio|холл\\p{L}*|лобби|вестибюл\\p{L}*|подъезд\\p{L}*|лифт\\p{L}*|коридор\\p{L}*|лестниц\\p{L}*|парковк\\p{L}*|стоянк\\p{L}*|гараж\\p{L}*|крыш\\p{L}*|кровл\\p{L}*|двор\\p{L}*|сад\\p{L}*|общего пользования|общ\\p{L}* (?:зон\\p{L}*|помещени\\p{L}*|труб\\p{L}*|стояк\\p{L}*)|домофон\\p{L}*|ворот\\p{L}*|подвал\\p{L}*|мусор\\p{L}*|почтов\\p{L}* ящик\\p{L}*|насос\\p{L}*|стояк\\p{L}*|фасад\\p{L}*|бассеин\\p{L}*|во всем (?:доме|здании)|у всех|у соседеи тоже|входн\\p{L}* двер\\p{L}* (?:дома|здания)'),
  lat('lobby|elevator|elevators|lift|hallway|hall|corridor|stairs|staircase|stairwell|parking|garage|car park|roof|rooftop|garden|yard|courtyard|common|shared|communal|public|intercom|buzzer|gate|basement|shelter|garbage|trash|chute|mailbox|mailboxes|pump|boiler room|machine room|main (?:water |sewer |sewage |drain |drainage |gas |electric(?:al)? |power |building )?(?:pipes?|piping|lines?|drains?|drainage|sewer|sewage|water|valve|supply|stack|panel|meter)|central (?:heating|system|boiler|pipe)|risers?|building(?:\'s)? (?:pipes?|piping|plumbing|system|infrastructure|sewer|drain|supply|roof|pump)|facade|exterior|outside wall|pool|gym|generator|whole building|entire building|all (?:the )?(?:apartments|flats|units|floors)|several apartments|other apartments|neighbou?rs? (?:also|too|have)|building(?:\'s)? (?:entrance|door|pipe|system)|entrance (?:door|of the building)|main entrance|front door of the building'),
  lat('hall|ascenseur|couloir|escalier|escaliers|palier|parking|garage|toit|toiture|jardin|cour|commun|commune|communs|communes|collectif|collective|parties communes|interphone|digicode|portail|sous sol|cave commune|local technique|local poubelle|poubelle|poubelles|ordures|vide ordures|boite aux lettres|boites aux lettres|pompe|chaufferie|colonnes?|(?:canalisation|tuyau|conduite|vanne|compteur)s? principa(?:l|le|ux|les)|(?:canalisations?|tuyauterie|tuyaux?|plomberie|systeme) de l\'immeuble|facade|piscine|tout l\'immeuble|tous les appartements|plusieurs appartements|entree de l\'immeuble|porte de l\'immeuble|salle technique')
)

const PRIVATE = re(
  lat('apartamento|departamento|mi casa|en casa|cocina|bano|ducha|inodoro|dormitorio|habitacion|sala de estar|fregadero|lavavajillas|lavadora|nevera|refrigerador|horno|квартир\\p{L}*|у меня дома|кухн\\p{L}*|ванн\\p{L}*|душ|душе|унитаз\\p{L}*|туалет\\p{L}*|спальн\\p{L}*|гостин\\p{L}*|раковин\\p{L}*|посудомо\\p{L}*|стиральн\\p{L}*|холодильник\\p{L}*|духовк\\p{L}*'),
  he('דירה|דירת|בבית|בביתי|לבית|אצלי|אצלנו|מטבח|סלון|מקלחת|מקלחות|אמבטיה|אמבט|שירותים|שרותים|אסלה|אסלא|ניאגרה|חדר\\s+ה?שינה|חדר\\s+ה?השינה|חדר\\s+ה?ילדים|חדר\\s+ה?הילדים|חדר\\s+ה?רחצה|חדר\\s+ה?הרחצה|ממ"ד|ממד|מרפסת|כיור|מדיח|מדיח\\s+ה?כלים|מכונת\\s+ה?כביסה|מייבש|מקרר|תנור|כיריים|דוד\\s+ה?שמש|דוד\\s+ה?חשמל|דוד\\s+ה?מים|פרטי|פרטית'),
  lat('apartment|apt|(?:my|our|the|in) flat|my home|our home|at home|in the house|my house|my place|our place|my unit|kitchen|bathroom|bath|shower|toilet|restroom|bedroom|living room|dining room|lounge|balcony|sink|dishwasher|washing machine|washer|dryer|fridge|refrigerator|oven|stove|private'),
  lat('appartement|appart|chez moi|chez nous|mon logement|cuisine|salle de bain|salle de bains|salle d\'eau|douche|toilettes|toilette|wc|chambre|salon|sejour|balcon|evier|lavabo|lave vaisselle|lave linge|machine a laver|frigo|refrigerateur|four|prive|privee')
)

export function classifyMaintenanceScope(text: string): MaintenanceScope {
  const t = normalizeScopeText(text)
  if (!t) return 'unspecified'
  const rest = t.replace(APARTMENT_AS_REFERENCE, ' ')
  if (COMMON.test(t) || HE_COMMON.test(foldHebrew(t))) return 'common'
  if (PRIVATE.test(rest)) return 'private'
  return 'unspecified'
}

export function isPrivateMaintenanceOutOfScope(
  text: string,
  privateMaintenanceCovered = false
): boolean {
  return !privateMaintenanceCovered && classifyMaintenanceScope(text) === 'private'
}

export function privateMaintenanceReply(lang: ResidentLang): string {
  if (lang === 'en') {
    return 'BINO handles maintenance in shared building areas only, so I can\'t open a request for an issue inside a private apartment. Please contact the apartment owner or a private technician. If the problem comes from a shared system (for example the main pipe or the roof), tell me and I\'ll help.'
  }
  if (lang === 'fr') {
    return 'BINO gere uniquement l\'entretien des parties communes, je ne peux donc pas ouvrir de demande pour un probleme dans un appartement prive. Contactez le proprietaire ou un artisan prive. Si le probleme vient d\'une installation commune (colonne principale, toit), precisez-le et je vous aiderai.'
  }
  if (lang === 'es') {
    return 'BINO solo gestiona el mantenimiento de las zonas comunes del edificio, así que no puedo abrir una solicitud por un problema dentro de un apartamento privado. Contacte con el propietario o con un técnico privado. Si el problema viene de una instalación común (por ejemplo, la tubería principal o el tejado), dígamelo y le ayudaré.'
  }
  if (lang === 'ru') {
    return 'BINO обслуживает только места общего пользования здания, поэтому я не могу открыть заявку по проблеме внутри частной квартиры. Обратитесь к владельцу квартиры или к частному мастеру. Если причина в общей системе (например, в общем стояке или крыше), напишите мне, и я помогу.'
  }
  return 'BINO מטפלת רק בתחזוקה בשטחים המשותפים של הבניין, ולכן אי אפשר לפתוח כאן קריאה לתקלה בתוך דירה פרטית. אפשר לפנות לבעל הדירה או לבעל מקצוע פרטי. אם מקור התקלה במערכת משותפת (למשל צנרת ראשית או הגג), כתבו לי ואעזור.'
}

export function isPrivateMaintenanceReply(text: string): boolean {
  return /inside a private apartment|dans un appartement prive|dentro de un apartamento privado|внутри частной квартиры|לתקלה בתוך דירה פרטית/.test(text)
}

const FAULT_SIGNAL =
  /נזיל|נוזל|דולף|דליפ|מטפטף|שבור|נשבר|תקוע|נתקע|סתו[םמ]|סתימ|מקולקל|התקלקל|תקלה|בעיה|לא\s+\S+|אין\s+|רטיבות|עובש|סדק|רעש|ריח|תיקון|לתקן|הצפה|מוצף|קצר|\b(?:leak\w*|broken|broke|stuck|clogged|blocked|not working|doesn'?t|don'?t|won'?t|isn'?t|stopped|no (?:water|hot|power|electricity|heat)|repair|fix|issue|problem|fault|drip\w*|flood\w*|mold|mould|crack\w*|noise|smell|damaged|fuite|cass[eé]e?|bouch[eé]e?|bloqu[eé]e?|panne|probl[eè]me|r[eé]par\w*|ne \w+ (?:pas|plus)|pas d|inond\w*|bruit|odeur|fissure)\b/i

/** Early check on raw inbound text, where an address with an apartment number is common. */
export function isPrivateMaintenanceReport(text: string): boolean {
  return (FAULT_SIGNAL.test(text) || esRuFault(text)) && isPrivateMaintenanceOutOfScope(text)
}

/** Shared scope verdict: host rules decide, the model may only decline unclear cases. */
export function isOutOfScopeRequest(
  text: string,
  modelDeclined = false,
  privateMaintenanceCovered = false
): boolean {
  if (privateMaintenanceCovered) return false
  const scope = classifyMaintenanceScope(text)
  return scope === 'private' || (modelDeclined && scope !== 'common')
}
