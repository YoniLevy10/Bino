import { isSpanishText } from '@/lib/whatsapp/whatsapp-es-ru'
/**
 * Immediate-danger detection for the resident WhatsApp channel.
 *
 * BINO manages common-area maintenance only. A match here produces one
 * limitation notice that points to public emergency services. It never opens,
 * merges into, or prioritizes a ticket, and it never alerts anyone.
 */
import type { ResidentLang } from '@/lib/whatsapp/whatsapp-bilingual-template'

export type EmergencyKind =
  | 'gas'
  | 'fire'
  | 'trapped_elevator'
  | 'electrical'
  | 'medical'
  | 'security'
  | 'general'

export type EmergencyClassification = { kind: EmergencyKind }

/** Lowercase, strip Latin accents and Hebrew niqqud, unify punctuation. */
export function normalizeScopeText(text: string): string {
  return (text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f\u0591-\u05c7]/g, '')
    .toLowerCase()
    .replace(/[’`׳]/g, "'")
    .replace(/[״“”]/g, '"')
    .replace(/[-–—_/]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

const B = '(?<![\\p{L}\\p{N}])'
const E = '(?![\\p{L}\\p{N}])'
/** Hebrew word with optional attached prefixes (ו, ה, ב, ל, מ, ש, כ). */
const he = (body: string) => `${B}[ובלמשהכ]{0,3}(?:${body})${E}`
const lat = (body: string) => `${B}(?:${body})${E}`
const re = (...parts: string[]) => new RegExp(parts.join('|'), 'u')
const reG = (...parts: string[]) => new RegExp(parts.join('|'), 'gu')

/** Fire-safety equipment and idioms are ordinary maintenance vocabulary. */
const EQUIPMENT_AND_IDIOMS = reG(
  lat('(?:alarma|detector|detectores|sistema|salida|puerta|escalera|extintor|manguera|prevencion|riesgo|proteccion|simulacro)s? (?:de |contra |anti )?(?:incendios?|fuego|humo|gas)|(?:luz|luces|iluminacion|salida|puerta|boton|escalera|generador|telefono)s? de emergencia|humo de (?:cigarr\\p{L}*|tabaco|barbacoa)|пожарн\\p{L}* (?:сигнализац\\p{L}*|двер\\p{L}*|выход\\p{L}*|лестниц\\p{L}*|кран\\p{L}*|гидрант\\p{L}*|щит\\p{L}*|рукав\\p{L}*|шкаф\\p{L}*|систем\\p{L}*|насос\\p{L}*)|(?:датчик\\p{L}*|систем\\p{L}*|сигнализац\\p{L}*|кнопк\\p{L}*) (?:дыма|пожара|пожарн\\p{L}*|пожаротушени\\p{L}*|газа)|авариин\\p{L}* (?:освещени\\p{L}*|выход\\p{L}*|кнопк\\p{L}*|свет\\p{L}*|ламп\\p{L}*|двер\\p{L}*|лестниц\\p{L}*|генератор\\p{L}*)|дым от (?:сигарет\\p{L}*|мангала)'),
  he('(?:כיבוי|גילוי|גלאי|מערכת|מערכות|דלת|דלתות|יציאת|מדרגות|ארון|ארונות|ברז|ברזי|עמדת|עמדות|לחצן|כפתור|אזעקת|התראת|התרעת|רכזת|בטיחות|מניעת|שחרור|מפוח|מפוחי|גלגלון|גלגלוני|מטף|מטפי|צינור|צינורות|לוח|ביקורת|אישור|משאבת|משאבות|ספרינקלרים)\\s+(?:של\\s+)?(?:ה)?(?:אש|עשן|שריפה|שרפה|כיבוי)'),
  he('(?:תאורת|תאורה|יציאת|יציאות|מדרגות|מדרגת|דלת|דלתות|כפתור|לחצן|לחצני|פעמון|שלט|שילוט|מערכת|גנרטור|מחולל|מתג|מפסק|נורת|נורות|מנורת|מנורות|מעלית|פנס|טלפון|קו|מקלט|חדר|נוהל|תרגיל|יציאה)\\s+(?:של\\s+)?(?:ה)?חירום'),
  he('(?:מערכת|מערכות|גלאי|גילוי|מונה|מוני|שעון|שעוני|בלוני|בלון|ארון|צנרת|צינור|ברז|חברת|תשתית|תשתיות|וסת|כיריים|כירי)\\s+(?:של\\s+)?(?:ה)?גז'),
  he('(?:גלאי|גילוי|אזעקת)\\s+(?:ה)?(?:דליפת\\s+)?גז'),
  he('(?:שריפת|שרפת)\\s+(?:ה)?(?:נורה|נורות|מנורה|מנורות)'),
  lat('fire\\s*(?:alarm|alarms|door|doors|exit|exits|extinguisher|extinguishers|escape|escapes|hose|hoses|hydrant|hydrants|sprinkler|sprinklers|safety|system|systems|panel|cabinet|pump|pumps|drill|drills|inspection|department|brigade|station|stairs|staircase|stairwell|equipment|protection|prevention|detection|detector|detectors|suppression|button|sign|signs|code|marshal|place|pit|wood|fighter|fighters|hazard|risk)'),
  lat('fireplace|firewood|firepit|campfire|bonfire'),
  lat('smoke\\s*(?:detector|detectors|alarm|alarms|sensor|sensors|vent|vents|extractor|extraction|free|break|breaks)'),
  lat('(?:cigarette|cigarettes|tobacco|hookah|bbq|barbecue|grill|smoking)\\s+smoke'),
  lat('smoke\\s+from\\s+(?:a\\s+|the\\s+)?(?:cigarette|cigarettes|bbq|barbecue|grill)'),
  lat('emergency\\s*(?:light|lights|lighting|lamp|lamps|exit|exits|door|doors|button|buttons|stairs|staircase|stairwell|bell|phone|generator|switch|sign|signs|call button|intercom|stop|number|numbers|contact|kit|power|lighting)'),
  lat('(?:gas)\\s*(?:meter|meters|detector|detectors|sensor|sensors|stove|cylinder|cylinders|tank|tanks|cabinet|company|supply|pipe|pipes|piping|valve|line|lines|bill|connection|system)'),
  lat('(?:detecteur|detecteurs|detection|alarme|alarmes|porte|portes|sortie|sorties|escalier|escaliers|systeme|securite|extincteur|extincteurs|extinction|prevention|risque|bouche|bouches|borne|robinet|armoire|protection|consignes?|exercice|issue|issues)\\s+(?:de\\s+|d\'\\s*|du\\s+|a\\s+|anti\\s+|contre\\s+(?:l\'\\s*)?)?(?:incendie|feu|fumee|gaz)'),
  lat('coupe\\s*feu|pare\\s*feu|anti\\s*feu|anti\\s*incendie|feu\\s+(?:rouge|vert|orange|tricolore|de circulation|de signalisation|d\'artifice)'),
  lat('(?:compteur|compteurs|chaudiere|bouteille|bouteilles|cuisiniere|plaque|tuyau|vanne|robinet|fournisseur)\\s+(?:de\\s+|a\\s+)?gaz'),
  lat('(?:eclairage|eclairages|lumiere|lumieres|lampe|lampes|sortie|sorties|issue|issues|escalier|escaliers|porte|portes|bouton|boutons|arret|sonnette|telephone|groupe|generateur|bloc|blocs|panneau|contact|numero)\\s+(?:d\'\\s*|de\\s+)?(?:urgence|secours)'),
  lat('feu\\s+de\\s+(?:secours|signalisation)')
)

const NEGATED = reG(
  lat('(?:no hay|sin|no es una|no es) (?:ningun |una |un )?(?:fuego|humo|incendio|gas|fuga de gas|olor a gas|chispas|peligro|emergencia|nadie dentro)|nadie (?:esta )?(?:atrapado|dentro|herido)|(?:нет|без) (?:огня|дыма|пожара|газа|запаха газа|утечки газа|искр|опасности)|(?:пожара|дыма|огня|газа|искр|опасности) нет|это не (?:экстренн\\p{L}*|авариин\\p{L}*)\\p{L}*|никто не (?:застрял|пострадал)|никого нет'),
  `${B}ו?(?:אין|בלי|ללא|לא)\\s+(?:שום\\s+|יותר\\s+|כבר\\s+)?(?:ריח\\s+(?:של\\s+)?)?(?:גז|עשן|אש|שריפה|שרפה|ניצוצות|סכנה|חירום|אנשים|אף אחד|מישהו)(?:\\s+(?:בפנים|בתוכה|בתוך))?${E}`,
  `${B}(?:אף אחד|אףאחד)\\s+(?:לא\\s+)?(?:תקוע|לכוד|נפגע|נפצע|בפנים)${E}`,
  `${B}(?:זה\\s+)?לא\\s+(?:מצב\\s+)?חירום${E}`,
  lat('(?:no|not|without|isn\'t|isnt|is not|there is no|there\'s no|not an?|no one|nobody|noone)\\s+(?:any\\s+|a\\s+|an\\s+)?(?:gas|fire|smoke|flames?|sparks?|danger|emergency|one inside|people inside|anyone inside|trapped|stuck inside|injured|hurt|inside)(?:\\s+(?:leak|smell|inside))?'),
  lat('(?:no one|nobody|noone)\\s+(?:is\\s+)?(?:trapped|stuck|inside|injured|hurt)'),
  lat('(?:pas|sans|aucun|aucune|ni)\\s+(?:de\\s+|d\'\\s*|du\\s+)?(?:gaz|feu|fumee|incendie|danger|urgence|etincelles?|odeur de gaz)'),
  lat('(?:ce n\'est pas|c\'est pas)\\s+une\\s+urgence'),
  lat('personne\\s+(?:n\'est\\s+)?(?:coince|coincee|bloque|bloquee|blesse|a l\'interieur|dedans)')
)

const NEAR = '[^.!?]{0,40}'

const GAS = re(
  lat('(?:fuga|escape|olor|huele|huelo|explosion) (?:fuerte |mucho )?(?:de |a )?gas|gas (?:se )?(?:escapa|fuga)|monoxido de carbono|(?:утечк\\p{L}*|запах\\p{L}*|пахнет|воняет|взрыв) (?:сильно )?газ\\p{L}*|газ (?:течет|утекает)|угарн\\p{L}* газ\\p{L}*'),
  he(`(?:ריח|מריח|מריחה|מריחים|הרחתי|דליפת|דליפה|דולף|דולפת|נזילת|נזילה|נוזל|בורח|בריחת|פיצוץ)\\s+(?:(?:חזק|חזקה|חריף|נורא|מוזר|קל|מאוד|ממש|של|כמו)\\s+){0,3}(?:ה)?גז`),
  he(`גז\\s+(?:דולף|נוזל|בורח|מתפשט)`),
  he(`(?:דליפה|נזילה)\\s+(?:ב|מ)(?:צנרת|צינור|בלוני|בלון|מערכת)\\s+(?:ה)?גז`),
  lat('gas\\s*(?:leak|leaks|leaking|leakage|smell|odou?r|fumes|explosion)'),
  lat('(?:smell|smells|smelling|smelled|smelt|odou?r|leak|leaking|leaks|leakage|fumes)\\s+(?:of\\s+|like\\s+|strong\\s+|a\\s+)*gas'),
  lat('gas\\s+(?:is\\s+)?(?:leaking|escaping|everywhere)'),
  lat('(?:fuite|odeur|sent|sens|sentez|sentons|emanation|explosion)\\s+(?:forte\\s+)?(?:de\\s+|du\\s+|le\\s+|d\')?gaz'),
  lat('gaz\\s+(?:fuit|qui fuit|s\'echappe)'),
  lat('carbon monoxide|monoxyde de carbone'),
  he('פחמן חד חמצני')
)

const FIRE = re(
  lat('incendios?|hay fuego|fuego en|en llamas|llamas en|hay llamas|humo|se (?:esta )?quemando|esta ardiendo|olor a quemado|пожар|пожара|горит (?:дом|здание|квартира|машина|подъезд|мусор\\p{L}*)|(?:дом|здание|квартира|машина|подъезд) горит|пламя|дым|дыма|дымом|задымлен\\p{L}*|запах гари|пахнет гарью|возгорани\\p{L}*'),
  he('שריפה|שרפה|שריפות|שרפות|דליקה|דלקה|להבות|להבה|בוער|בוערת|בוערים|בוערות|עשן'),
  `${B}(?:יש|פרצה|עולה|עלתה|עלה|עולים)\\s+(?:ב)?אש${E}`,
  `${B}אש\\s+(?:ב|מ)[א-ת]+`,
  `^(?:הצילו\\s+)?אש[!. ]*$`,
  `${B}(?:ה)?(?:בניין|בנין|לובי|חניון|דירה|בית|מחסן|רכב|אוטו)\\s+(?:נשרף|נשרפת)${E}`,
  he('ריח\\s+(?:של\\s+)?(?:שרוף|שריפה|שרפה|עשן|פלסטיק שרוף|חשמל שרוף)'),
  lat('on fire|caught fire|catching fire|there(?:\'s| is|s)\\s+(?:a\\s+)?(?:big\\s+|small\\s+)?fire|fire\\s+(?:in|at|on|broke|started|has|is|coming|spreading|outside|inside)|(?:a|the)\\s+fire(?!\\s*\\w)|help\\s+fire|fire\\s+help'),
  `^fire[!. ]*$`,
  lat('flames?|smoke|burning smell|smell(?:s|ing)?\\s+(?:of\\s+|like\\s+)?(?:something\\s+)?burn(?:ing|t|ed)|(?:is|are|it\'s|its)\\s+burning|building burning'),
  lat('incendie|au feu|il y a (?:le|un|du) feu|le feu|en feu|pris feu|prend feu|flammes?|fumee|odeur de brule|ca brule|est en train de bruler')
)

const ELEVATOR = re(he('מעלית|מעליות'), lat('elevator|elevators|lift|lifts|ascenseur|ascenseurs'), lat('ascensor\\p{L}*|elevador\\p{L}*|лифт\\p{L}*'))
const PERSON_TRAPPED = re(
  lat('atrapad[oa]s?|encerrad[oa]s?|(?:estoy|estamos|alguien|personas?|gente|ninos?|vecin[oa]s?|mi madre|mi padre|mi hijo|mi hija) (?:esta |estan )?(?:atascad[oa]s?|dentro)|no (?:puedo|podemos|puede|pueden) salir|(?:я|мы|кто то|человек|люди|ребенок|дети|сосед\\p{L}*|мама|папа|он|она|они) застрял\\p{L}*|застрял[аи]? (?:в|внутри) лифт\\p{L}*|(?:люди|человек|кто то|ребенок|дети) внутри|с людьми|не (?:могу|можем|может|могут) выити|заблокирован[аы]? в лифте'),
  he('לכוד|לכודה|לכודים|לכודות|נלכד|נלכדה|נלכדו|נלכדתי|נלכדנו|נתקעתי|נתקענו|כלוא|כלואה|כלואים|כלואות'),
  `${B}(?:אני|אנחנו|אנו|מישהו|מישהי|ילד|ילדה|ילדים|הילדים|הילד|הילדה|אנשים|דייר|דיירת|דיירים|שכן|שכנה|שכנים|אמא|אבא|סבא|סבתא|אישה|אשה|גבר|אדם|בני|בתי|אשתי|בעלי|הבן שלי|הבת שלי|משפחה|קשיש|קשישה|זקן|זקנה|תינוק|הם|הוא|היא)\\s+(?:שלי\\s+)?(?:תקוע|תקועים|תקועות|נתקע|נתקעה|נתקעו)${E}`,
  `${B}(?:אני|אנחנו|מישהי|ילדה|הילדה|דיירת|שכנה|אמא|סבתא|אישה|אשה|אשתי|בתי|הבת שלי|קשישה|זקנה|היא)\\s+(?:שלי\\s+)?(?:תקועה|נתקעה)${E}`,
  `${B}(?:תקוע|תקועים|תקועות|תקועה)\\s+(?:בתוך\\s+(?:ה)?מעלית|במעלית)${E}`,
  `${B}(?:אנשים|אדם|מישהו|מישהי|ילדים|ילד|ילדה|דיירים|דייר|שכנים|שכן|משפחה|אמא|סבתא|סבא|קשיש|קשישה)\\s+(?:עדיין\\s+)?(?:בפנים|בתוכה|בתוך|במעלית|בתוך המעלית)${E}`,
  `${B}ו?(?:אני|אנחנו|אנו)\\s+(?:עדיין\\s+)?(?:בפנים|בתוכה|תקוע|תקועה|תקועים)${E}`,
  `${B}(?:יש|עם)\\s+(?:בפנים|בתוכה)\\s+(?:אנשים|אדם|מישהו|מישהי|ילדים|ילד|ילדה|דיירים|שכנים|משפחה)${E}`,
  `${B}(?:תקועה|נתקעה|נעצרה|עומדת)\\s+עם\\s+(?:אנשים|אדם|מישהו|מישהי|ילדים|ילד|ילדה|דיירים|שכנים|משפחה)${E}`,
  `${B}(?:לא|אי)\\s+(?:יכול|יכולה|יכולים|יכולות|מצליח|מצליחה|מצליחים|אפשר)\\s+(?:לצאת|להיחלץ)${E}`,
  lat('(?:i\'m|im|i am|we\'re|we are|someone|somebody|someone\'s|someone is|somebody is|people|people are|person|person is|child|kid|kids|children|baby|man|woman|neighbou?r|mother|father|mom|dad|wife|husband|son|daughter|resident|residents|they|they\'re|he|she|he\'s|she\'s|family|passengers?)\\s+(?:is\\s+|are\\s+|was\\s+|got\\s+|have been\\s+|has been\\s+)?(?:trapped|stuck|locked|caught)'),
  lat('(?:trapped|stuck|locked|caught)\\s+(?:in|inside)\\s+(?:the\\s+|an?\\s+)?(?:elevator|lift)'),
  lat('(?:someone|somebody|people|persons?|child|kids?|children|passengers?|residents?|family|neighbou?r)\\s+(?:are\\s+|is\\s+|still\\s+)?(?:inside|in it|in there|trapped|stuck)'),
  lat('(?:stuck|stopped)\\s+with\\s+(?:someone|somebody|people|a person|a child|kids|children|passengers)'),
  lat('(?:can\'t|cannot|can not|unable to)\\s+get\\s+out'),
  lat('(?:je suis|nous sommes|on est|quelqu\'un|quelqu un|personne|personnes|enfant|enfants|gens|voisin|voisine|ma mere|mon pere|mon fils|ma fille|ma femme|mon mari|il est|elle est|ils sont|elles sont|famille)\\s+(?:est\\s+|sont\\s+)?(?:coince|coincee|coinces|coincees|bloque|bloquee|bloques|bloquees|enferme|enfermee|enfermes|enfermees|prisonnier|prisonniers)'),
  lat('(?:coince|coincee|coinces|coincees|bloques|bloquees|enferme|enfermee|enfermes)\\s+dans\\s+(?:l\'\\s*|un\\s+)?ascenseur'),
  lat('(?:quelqu\'un|quelqu un|personnes|gens|enfants?|passagers?|famille)\\s+(?:sont\\s+|est\\s+)?(?:a l\'interieur|dedans|coinces?|coincees?|bloques|bloquees)'),
  lat('(?:peux|pouvons|peut|peuvent)\\s+pas\\s+sortir')
)

const ELECTRICAL = re(
  lat('chispas|descarga electrica|electrocut\\p{L}*|cables? (?:electricos? )?(?:pelados?|expuestos?|sueltos? con corriente)|(?:agua|fuga)[^.!?]{0,40}(?:cuadro|tablero|panel) electrico|искры|искрит|искрят|ударило током|бьет током|бьет током|удар током|оголенн\\p{L}* провод\\p{L}*|провод\\p{L}* оголен\\p{L}*|(?:вода|протечка)[^.!?]{0,40}(?:электрощит\\p{L}*|электрическ\\p{L}* щит\\p{L}*)'),
  he('ניצוצות|ניצוץ|מתיז ניצוצות|התחשמל|התחשמלתי|התחשמלות|מתחשמל|מתחשמלת|מחשמל|מחשמלת|מכת חשמל|קיבלתי חשמל'),
  he(`(?:חוט|חוטי|חוטים|כבל|כבלי|כבלים)\\s+(?:של\\s+)?(?:ה)?חשמל(?:יים|י)?\\s+(?:ה)?(?:חשוף|חשופים|קרועים|קרוע)`),
  he(`(?:חוט|חוטי|חוטים|כבל|כבלי|כבלים)\\s+(?:ה)?(?:חשוף|חשופים)`),
  `${B}[ובמש]?(?:מים|נזילה|דליפה|נוזלים|מטפטפים|מטפטף)${NEAR}(?:על\\s+|לתוך\\s+|בתוך\\s+|מתוך\\s+|ל|ב|מ)(?:ה)?(?:לוח|ארון|שקע)\\s+(?:ה)?חשמל${E}`,
  he(`(?:לוח|ארון)\\s+(?:ה)?חשמל\\s+(?:רטוב|מוצף|מלא מים|מטפטף)`),
  lat('sparks|sparking|sparks flying|electrocut\\w*|electric(?:al)? shock|got shocked|live wires?|live cables?'),
  lat('exposed\\s+(?:live\\s+)?(?:electric(?:al)?\\s+)?(?:wires?|wiring|cables?)'),
  lat('(?:electric(?:al)?\\s+)?(?:wires?|wiring|cables?)\\s+(?:are\\s+|is\\s+)?exposed'),
  lat(`(?:water|leak\\w*|dripping)${NEAR}(?:electrical|electric|breaker|fuse)\\s*(?:panel|box|board|cabinet|outlet|socket)`),
  lat(`(?:electrical|electric|breaker|fuse)\\s*(?:panel|box|board|cabinet)${NEAR}(?:water|wet|flooded|leak\\w*)`),
  lat('etincelles?|electrocut\\w*|electris\\w*|choc electrique|decharge electrique'),
  lat('(?:fils?|cables?)\\s+(?:electriques?\\s+)?(?:denudes?|a nu|nus?|sous tension)'),
  lat(`(?:eau|fuite)${NEAR}(?:tableau|armoire|coffret|prise)\\s+electrique`),
  lat(`(?:tableau|armoire|coffret)\\s+electrique${NEAR}(?:eau|mouille|inonde|fuite)`)
)

const MEDICAL = re(
  lat('inconsciente|no respira|no puedo respirar|infarto|ataque al corazon|ataque cardiaco|se desmayo|desmayad[oa]|sangra mucho|gravemente herid[oa]|(?:necesito|necesitamos|llamen a|llame a) una ambulancia|emergencia medica|без сознания|не дышит|не могу дышать|сердечн\\p{L}* приступ|инфаркт|потерял\\p{L}* сознание|упал\\p{L}* в обморок|сильное кровотечение|истекает кровью|тяжело ранен\\p{L}*|(?:вызовите|нужна|нужно вызвать) скор\\p{L}*'),
  he('התעלף|התעלפה|התעלפתי|מחוסר הכרה|מחוסרת הכרה|לא נושם|לא נושמת|לא יכול לנשום|לא יכולה לנשום|קשה לי לנשום|התקף לב|דום לב|מדמם|מדממת|דימום חזק|יש פצוע|יש פצועים|נפצע קשה|נפצעה קשה|צריך אמבולנס|תזמינו אמבולנס|צריך עזרה רפואית|צריכה עזרה רפואית'),
  lat('unconscious|not breathing|can\'t breathe|cannot breathe|can not breathe|heart attack|having a stroke|is bleeding|bleeding heavily|badly injured|seriously injured|need an ambulance|call an ambulance|fainted|passed out|medical emergency|(?:someone|somebody|he|she|man|woman|neighbou?r)\\s+(?:has\\s+)?collapsed'),
  lat('inconscient|inconsciente|ne respire pas|respire plus|crise cardiaque|saigne beaucoup|gravement blesse|gravement blessee|appelez une ambulance|appelez le samu|evanoui|evanouie|urgence medicale')
)

const SECURITY = re(
  lat('intrusos?|ladron|ladrones|me estan robando|estan robando|me atacan|me atacaron|me estan atacando|con (?:una pistola|un cuchillo|un arma)|(?:objeto|paquete|bolso) sospechoso|hay una bomba|disparos|me amenaza|грабител\\p{L}*|взломщик\\p{L}*|грабят|на меня напали|нападение|с (?:пистолетом|ножом|оружием)|подозрительн\\p{L}* (?:предмет|пакет|сумк\\p{L}*)|угроза взрыва|выстрелы|мне угрожа\\p{L}*'),
  he('יש פורץ|יש פורצים|פורצים לי|פורץ לי|מנסים לפרוץ|מנסה לפרוץ|שוד|שודדים אותי|תוקפים אותי|תוקף אותי|הותקפתי|מרביץ|מרביצים|עם אקדח|עם סכין|חפץ חשוד|יש פצצה|מחבל|מחבלים|יש ירי|יריות|מאיים עליי|מאיים עלי|מאיימת עליי|יש גנב|יש גנבים'),
  lat('intruder|intruders|burglar|burglars|burglary in progress|(?:someone|somebody|they)\\s+(?:is\\s+|are\\s+)?breaking in|being robbed|being attacked|attacking me|attacked me|assault|has a (?:gun|knife|weapon)|with a (?:gun|knife|weapon)|suspicious (?:object|package|bag|item)|bomb threat|there is a bomb|gunshots?|threatening me'),
  lat('intrus|cambrioleur|cambrioleurs|agression|je me fais agresser|agresseur|avec une arme|avec un couteau|colis suspect|objet suspect|alerte a la bombe|coups de feu|me menace')
)

const GENERAL = re(
  lat('es una emergencia|hay una emergencia|socorro|auxilio|(?:estoy|estamos|esta) en peligro|peligro (?:inmediato|de muerte)|(?:techo|pared|edificio|balcon) se (?:derrumbo|esta derrumbando|cayo)|это (?:экстренн\\p{L}*|чрезвычаин\\p{L}*)\\p{L}*|спасите|помогите срочно|(?:я|мы) в опасности|опасность для жизни|обрушил\\p{L}* (?:потолок|стена|балкон|здание)|(?:потолок|стена|балкон|здание) обрушил\\p{L}*'),
  he('מצב חירום|מקרה חירום|זה חירום|הצילו|סכנת חיים|סכנה מיידית|סכנה מידית|(?:התקרה|תקרה|הקיר|קיר|הבניין|בניין|המרפסת|מרפסת)\\s+(?:התמוטט|התמוטטה|מתמוטט|מתמוטטת|קורס|קורסת|קרס|קרסה)|(?:התמוטט|התמוטטה|קרס|קרסה)\\s+(?:ה)?(?:תקרה|קיר|בניין|מרפסת)'),
  `^חירום[!. ]*$`,
  lat('(?:this is|it\'s|its|it is|there is|there\'s|have) an emergency|emergency help|help emergency|life threatening|(?:i\'m|i am|we are|we\'re|someone is|is) in danger|immediate danger|(?:ceiling|wall|building|balcony)\\s+(?:is\\s+|has\\s+)?(?:collapsing|collapsed)'),
  `^(?:emergency|sos|help)[!. ]*$`,
  lat('c\'est une urgence|au secours|danger de mort|(?:suis|sommes|est) en danger|danger immediat|(?:plafond|mur|immeuble|balcon)\\s+(?:s\'effondre|s\'est effondre)')
)

/** Past or resolved incidents followed by a repair request stay maintenance. */
const PAST_INCIDENT = re(
  lat('(?:despues del?|tras el|danos del?) (?:incendio|fuego)|(?:после|вследствие) пожара|пожар (?:потушили|потушен)'),
  `${B}(?:אחרי|לאחר|בעקבות|מאז|נזקי|נזק מ|סימני|שאריות|לפני שבוע|לפני חודש|הייתה|היתה)\\s*(?:ה)?(?:שריפה|שרפה|דליקה|דליפת גז|קצר)${E}`,
  `${B}(?:שריפה|שרפה|דליקה|האש)\\s+(?:כובתה|כובה|נגמרה|שהייתה|שהיתה|של אתמול|מאתמול)${E}`,
  lat('(?:after|since|following|damage from|damaged by)\\s+(?:the\\s+|a\\s+|last week\'s\\s+)?(?:fire|gas leak|smoke)'),
  lat('(?:fire|smoke)\\s+damage'),
  lat('(?:fire)\\s+(?:is out|was put out|has been put out|last week|yesterday|last month)'),
  lat('(?:apres|depuis|suite a|degats de)\\s+(?:l\'\\s*|le\\s+|un\\s+)?(?:incendie|feu)'),
  lat('(?:incendie|feu)\\s+(?:est\\s+)?eteint')
)
const ONGOING = re(
  lat('ahora mismo|en llamas|прямо сеичас|пламя'),
  `${B}(?:עכשיו|כרגע|בוער|בוערת|להבות)${E}`,
  lat('right now|currently|flames?|on fire|en ce moment|flammes?|en feu')
)

/** Maintenance phrasing that shares words with danger reports. */
const FALSE_FRIENDS = reG(
  lat('(?:light|lights|bulb|bulbs|lamp|lamps|led)\\s+(?:is|are)\\s+(?:still\\s+)?burning'),
  `${B}(?:ה)?(?:צבע|צנרת|צינור|ברז|רדיאטור)\\s+(?:מדמם|מדממת)${E}`,
  `${B}(?:ה)?(?:נורה|מנורה|תאורה)\\s+בוערת${E}`,
  lat('(?:pipe|radiator|paint|valve)\\s+is\\s+bleeding'),
  `${B}(?:ריח\\s+(?:של\\s+)?)?עשן\\s+(?:של\\s+)?(?:סיגריות|סיגריה|נרגילה|מנגל)${E}`,
  lat('fumee\\s+de\\s+(?:cigarette|cigarettes|barbecue)')
)

export function classifyEmergency(text: string): EmergencyClassification | null {
  const raw = normalizeScopeText(text)
  if (!raw) return null

  const gasText = raw.replace(NEGATED, ' ')
  if (GAS.test(gasText)) {
    if (!(PAST_INCIDENT.test(gasText) && !ONGOING.test(gasText))) return { kind: 'gas' }
  }

  const t = gasText
    .replace(EQUIPMENT_AND_IDIOMS, ' ')
    .replace(FALSE_FRIENDS, ' ')
    .replace(/\s+/g, ' ')
    .trim()

  const past = PAST_INCIDENT.test(t) && !ONGOING.test(t)
  if (!past && FIRE.test(t)) return { kind: 'fire' }
  if (ELEVATOR.test(t) && PERSON_TRAPPED.test(t)) return { kind: 'trapped_elevator' }
  if (ELECTRICAL.test(t)) return { kind: 'electrical' }
  if (MEDICAL.test(t)) return { kind: 'medical' }
  if (SECURITY.test(t)) return { kind: 'security' }
  if (GENERAL.test(t)) return { kind: 'general' }
  return null
}

const SERVICES: Record<ResidentLang, Record<EmergencyKind, string>> = {
  he: {
    gas: 'צאו מהאזור והתקשרו עכשיו לכבאות והצלה 102.',
    fire: 'התקשרו עכשיו לכבאות והצלה 102.',
    trapped_elevator: 'התקשרו עכשיו לכבאות והצלה 102.',
    electrical: 'התרחקו מהמקום והתקשרו עכשיו לכבאות והצלה 102 או למוקד חברת החשמל 103.',
    medical: 'התקשרו עכשיו למד"א 101.',
    security: 'התקשרו עכשיו למשטרה 100.',
    general: 'התקשרו עכשיו לשירותי החירום: משטרה 100, מד"א 101, כבאות והצלה 102.',
  },
  en: {
    gas: 'Leave the area and call the fire and rescue service at 102 now.',
    fire: 'Call the fire and rescue service at 102 now.',
    trapped_elevator: 'Call the fire and rescue service at 102 now.',
    electrical: 'Keep away and call the fire and rescue service at 102 or the electric company at 103 now.',
    medical: 'Call an ambulance (Magen David Adom) at 101 now.',
    security: 'Call the police at 100 now.',
    general: 'Call emergency services now: police 100, ambulance 101, fire and rescue 102.',
  },
  fr: {
    gas: 'Quittez les lieux et appelez les pompiers au 102 maintenant.',
    fire: 'Appelez les pompiers au 102 maintenant.',
    trapped_elevator: 'Appelez les pompiers au 102 maintenant.',
    electrical: 'Eloignez-vous et appelez les pompiers au 102 ou la compagnie d\'electricite au 103 maintenant.',
    medical: 'Appelez une ambulance (Magen David Adom) au 101 maintenant.',
    security: 'Appelez la police au 100 maintenant.',
    general: 'Appelez les secours maintenant : police 100, ambulance 101, pompiers 102.',
  },
  es: {
    gas: 'Salga de la zona y llame ahora a bomberos al 102.',
    fire: 'Llame ahora a bomberos al 102.',
    trapped_elevator: 'Llame ahora a bomberos al 102.',
    electrical: 'Aléjese y llame ahora a bomberos al 102 o a la compañía eléctrica al 103.',
    medical: 'Llame ahora a una ambulancia al 101.',
    security: 'Llame ahora a la policía al 100.',
    general: 'Llame ahora a emergencias: policía 100, ambulancia 101, bomberos 102.',
  },
  ru: {
    gas: 'Покиньте зону и немедленно звоните в пожарную службу 102.',
    fire: 'Немедленно звоните в пожарную службу 102.',
    trapped_elevator: 'Немедленно звоните в пожарную службу 102.',
    electrical: 'Отойдите и немедленно звоните в пожарную службу 102 или в электрокомпанию 103.',
    medical: 'Немедленно звоните в скорую 101.',
    security: 'Немедленно звоните в полицию 100.',
    general: 'Немедленно звоните в экстренные службы: полиция 100, скорая 101, пожарные 102.',
  },
}

const US_CALL: Record<ResidentLang, string> = {
  he: 'התקשרו עכשיו ל-911.',
  en: 'Call 911 now.',
  fr: 'Appelez le 911 maintenant.',
  es: 'Llame ahora al 911.',
  ru: 'Немедленно звоните 911.',
}

/** Fixed host copy. The model never writes this. */
export function emergencyResidentCopy(kind: EmergencyKind, lang: ResidentLang): string {
  const call = SERVICES[lang][kind]
  if (lang === 'en') {
    return `BINO handles maintenance in shared building areas only and is not an emergency service. ${call} No request was opened and no one was alerted through this chat.`
  }
  if (lang === 'fr') {
    return `BINO gere uniquement l'entretien des parties communes et n'est pas un service d'urgence. ${call} Aucune demande n'a ete creee et personne n'a ete alerte via ce chat.`
  }
  if (lang === 'es') {
    return `BINO solo gestiona el mantenimiento de las zonas comunes y no es un servicio de emergencias. ${call} No se abrió ninguna solicitud y nadie fue alertado por este chat.`
  }
  if (lang === 'ru') {
    return `BINO обслуживает только места общего пользования и не является экстренной службой. ${call} Заявка не открыта, и никто не был уведомлён через этот чат.`
  }
  return `BINO מטפלת רק בתחזוקה בשטחים המשותפים של הבניין ואינה שירות חירום. ${call} לא נפתחה קריאה ואף אחד לא קיבל התראה דרך הצ'אט הזה.`
}

export function isEmergencyResidentCopy(text: string): boolean {
  return /is not an emergency service|n'est pas un service d'urgence|no es un servicio de emergencias|не является экстренной службой|ואינה שירות חירום/.test(text)
}

const FRENCH_HINT =
  /\b(?:il y a|le feu|au feu|au secours|fumee|incendie|gaz|odeur|quelqu'un|je suis|nous sommes|coincee?s?|etincelles?|fils?|dans|chez moi|cuisine|chambre|salle de bain|douche|mon|ma|mes|les|une|est|pas|c'est|urgence|evier|robinet|volet)\b/

/** Language for fixed scope notices; catches short French messages the general detector misses. */
export function scopeNoticeLanguage(text: string, fallback: ResidentLang | null): ResidentLang {
  if (/[\u0590-\u05FF]/.test(text)) return 'he'
  if (/[\u0400-\u04FF]{2}/.test(text)) return 'ru'
  if (fallback === 'es' || isSpanishText(text)) return 'es'
  if (fallback === 'fr') return 'fr'
  if (FRENCH_HINT.test(normalizeScopeText(text))) return 'fr'
  return fallback || 'he'
}

/** Swap Israeli emergency numbers in fixed notices for 911. */
export function toUsEmergencyCopy(body: string): string {
  if (!/\b10[0-3]\b/.test(body)) return body
  let out = body
  for (const lang of Object.keys(SERVICES) as ResidentLang[]) {
    for (const line of new Set(Object.values(SERVICES[lang]))) out = out.replace(line, US_CALL[lang])
  }
  return out.replace(/\s?:\s?[^.:]*100,[^.]*102/, ' 911')
}
