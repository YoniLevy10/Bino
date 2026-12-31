/**
 * Spanish and Russian support for the WhatsApp host replies.
 * he/en/fr keep their inline wording; the Hebrew fallback passes through `hostCopy`.
 */
import type { ResidentLang } from '@/lib/whatsapp/whatsapp-bilingual-template'

/** [Hebrew source, Spanish, Russian]. `{0}` marks interpolated values. */
export const ES_RU_HOST_COPY: Array<[string, string, string]> = [
  ['כדי להמשיך כתבו את כתובת הבניין (רחוב ומספר).', 'Para continuar, envíe la dirección del edificio (calle y número).', 'Чтобы продолжить, напишите адрес здания (улицу и номер дома).'],
  ['הבניין: {0}. כתבו בקצרה מה התקלה ואפתח אותה.', 'Edificio: {0}. Describa brevemente el problema y dónde está.', 'Здание: {0}. Кратко опишите проблему и где она находится.'],
  ['הבנתי: «{0}». איפה בדיוק בשטח המשותף (קומה, לובי, חדר מדרגות, חניון)?', 'Entendido: «{0}». ¿Dónde exactamente en las zonas comunes (planta, vestíbulo, escaleras, estacionamiento)?', 'Понятно: «{0}». Где именно в местах общего пользования (этаж, холл, лестница, парковка)?'],
  ['אפשר לפרט איפה בשטח המשותף זה נמצא ומה בדיוק לא תקין?', '¿Puede indicar dónde está en las zonas comunes y qué falla exactamente?', 'Подскажите, где это в местах общего пользования и что именно не работает?'],
  ['תודה. מה בדיוק לא תקין, והאם זה דחוף להיום?', 'Gracias. ¿Qué falla exactamente y es urgente para hoy?', 'Спасибо. Что именно не работает и нужно ли это срочно сегодня?'],
  ['אפשר לעזור בתקלת אחזקה, בקישור לאזור הדיירים, או בהעברה למנהל.', 'Puedo ayudar con una avería, el enlace al área de residentes o el contacto con el administrador.', 'Я могу помочь с неисправностью, ссылкой на кабинет жильца или связать с управляющим.'],
  ['אי אפשר לבצע תשלום כאן. אפשר לתאר תקלת אחזקה, לבקש קישור לאזור הדיירים, או לבקש מנהל.', 'Aquí no puedo procesar pagos. Puede describir una avería, pedir el enlace al área de residentes o pedir hablar con el administrador.', 'Здесь нельзя провести оплату. Можно описать неисправность, запросить ссылку на кабинет жильца или позвать управляющего.'],
  ['הנה האזור האישי של הדיירים בבניין שלכם:', 'Aquí está el área de residentes de su edificio:', 'Вот кабинет жильца вашего здания:'],
  ['איך אפשר לעזור? אפשר לתאר תקלה או לבקש את הקישור לאזור הדיירים.', '¿En qué puedo ayudar? Puede describir un problema o pedir el enlace al área de residentes.', 'Чем могу помочь? Опишите проблему или запросите ссылку на кабинет жильца.'],
  ['נמצאו כמה בניינים:', 'Coinciden varios edificios:', 'Найдено несколько зданий:'],
  ['השיבו עם שם הבניין.', 'Responda con el nombre del edificio.', 'Ответьте названием здания.'],
  ['תקלה טכנית. נסו שוב עוד רגע.', 'Error técnico. Inténtelo de nuevo en un momento.', 'Техническая ошибка. Попробуйте ещё раз через минуту.'],
  ['מה התקלה, ואיפה בדיוק בבניין?', '¿Cuál es el problema y dónde exactamente está en el edificio?', 'Что случилось и где именно в здании?'],
  ['כדי לעדכן אותך במערכת — מה שמך?', 'Para registrarle en el sistema, ¿cuál es su nombre?', 'Чтобы добавить вас в систему, как вас зовут?'],
  ['אנא אשר את הפרטים — השם שלך: {0}, טלפון: {1}. (כן / לא)', 'Confirme sus datos — nombre: {0}, teléfono: {1}. (sí / no)', 'Подтвердите данные — имя: {0}, телефон: {1}. (да / нет)'],
  ['תודה. מה התקלה?', 'Gracias. ¿Cuál es el problema?', 'Спасибо. Что случилось?'],
  ['מה התקלה?', '¿Cuál es el problema?', 'Что случилось?'],
  ['השיבו 1, 2, …', 'Responda 1, 2, …', 'Ответьте 1, 2, …'],
  ['לא מצאתי. רחוב + מספר, או QR.', 'No encontré el edificio. Calle y número, o código QR.', 'Здание не найдено. Улица и номер дома или QR-код.'],
  ['תקלה טכנית. נסו שוב או סרקו את קוד ה-QR בבניין.', 'Error técnico. Inténtelo de nuevo o escanee el código QR del edificio.', 'Техническая ошибка. Попробуйте ещё раз или отсканируйте QR-код здания.'],
  ['תודה. תקלה #{0} כבר פתוחה.', 'Gracias. La solicitud #{0} ya está abierta.', 'Спасибо. Заявка #{0} уже открыта.'],
  ['הוספנו את הפרט לתקלה #{0}.', 'Añadido a la solicitud #{0}.', 'Добавлено к заявке #{0}.'],
  ['רגע, מטפל בבקשה שלכם.', 'Un momento, estoy procesando su solicitud.', 'Минуту, обрабатываю ваш запрос.'],
  ['מה כתובת הבניין? (רחוב + מספר)', '¿Cuál es la dirección del edificio? (calle y número)', 'Какой адрес здания? (улица и номер дома)'],
  ['העברתי למנהלת — היא תענה כאן בוואטסאפ.', 'He pasado su mensaje al administrador del edificio. Le responderá aquí por WhatsApp.', 'Я передал сообщение управляющему. Вам ответят здесь, в WhatsApp.'],
]

const COMPILED = ES_RU_HOST_COPY.map(([he, es, ru]) => ({
  re: new RegExp('^' + he.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\\\{\d\\\}/g, '([\\s\\S]*?)') + '$'),
  es,
  ru,
}))

/** Hebrew fallback of a host reply, rendered in Spanish or Russian when needed. */
export function hostCopy(lang: ResidentLang, he: string): string {
  if (lang !== 'es' && lang !== 'ru') return he
  for (const c of COMPILED) {
    const m = c.re.exec(he)
    if (m) return c[lang].replace(/\{(\d)\}/g, (_, n) => m[Number(n) + 1] ?? '')
  }
  return he
}

const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')

const ES_STRONG = new Set(
  ('hola gracias edificio apartamento ascensor elevador fuga averia puerta ventana escalera escaleras pasillo vestibulo sotano ' +
    'estacionamiento aparcamiento garaje techo azotea cocina bano ducha inodoro grifo tuberia bombilla luz agua rota roto ' +
    'funciona funcionan cierra abre atascado atascada atascada gotea gotera humedad inundacion olor ruido basura ' +
    'hay esta estan tengo tenemos necesito quiero puedo puede pueden ayuda donde cuando porque tambien ahora ' +
    'buenos buenas dias tardes noches vecino vecinos administrador solicitud enlace problema piso planta incendio humo').split(' ')
)
const ES_WEAK = new Set('el los las una del al por para con mi mis nuestro nuestra muy pero desde hace y es'.split(' '))
const OTHER = new Set(
  ('the is are was not in with for my our there have has does and please hello thanks broken working door light water leak elevator building ' +
    'le les du des une est sont pas dans avec pour chez mon je nous vous il elle bonjour merci fuite panne ascenseur immeuble porte eau lumiere').split(' ')
)

/** True when Latin text reads as Spanish rather than English or French. */
export function isSpanishText(text: string): boolean {
  if (/[¿¡ñ]/i.test(text)) return true
  const words = fold(text).split(/[^a-z]+/).filter(Boolean)
  let es = /[áíóú]/i.test(text) ? 1 : 0
  let other = /[àâçèêëîïôùûœ]/i.test(text) ? 2 : 0
  for (const w of words) {
    if (ES_STRONG.has(w)) es += 2
    else if (ES_WEAK.has(w)) es += 1
    if (OTHER.has(w)) other += 1
  }
  return es >= 2 && es > other
}

export function isCyrillicText(text: string): boolean {
  const cyr = (text.match(/[\u0400-\u04FF]/g) || []).length
  if (cyr < 2) return false
  return cyr >= (text.match(/[A-Za-zÀ-ÿ]/g) || []).length && cyr >= (text.match(/[\u0590-\u05FF]/g) || []).length
}

const words = (body: string) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${body})(?![\\p{L}\\p{N}])`, 'u')
const stems = (body: string) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${body})`, 'u')
const test = (re: RegExp) => (text: string) => re.test(fold(text))

export const esRuLocation = test(stems(
  'piso|planta|vestibulo|pasillo|escalera|ascensor|elevador|estacionamiento|aparcamiento|garaje|sotano|tejado|techo|azotea|jardin|porton|entrada|apartamento|cocina|bano|todo el edificio|' +
  'этаж|холл|лобби|вестибюл|подъезд|коридор|лестниц|лифт|парковк|стоянк|гараж|подвал|крыш|кровл|двор|ворот|вход|квартир|кухн|ванн|всем доме|во всем здании'
))
export const esRuFault = test(stems(
  'fuga|gotera|gotea|rot[oa]|averi|no funciona|no abre|no cierra|no enciende|atascad|atasc|inunda|parpadea|danad|estropead|puerta|ascensor|elevador|calefaccion|olor|ruido|bombilla|interfono|portero automatico|' +
  'протеч|протека|течет|течь|утечк|слом|поломк|неисправ|не работа|не открыва|не закрыва|не горит|застря|затоп|мига|двер|лифт|отоплен|запах|шум|лампочк|домофон|канализац|засор|забит'
))
export const esRuLeak = test(stems('fuga|gotera|gotea|inunda|alcantarill|протеч|протека|течет|утечк|затоп|канализац'))
export const esRuUrgent = test(stems('urgente|emergencia|срочн|аварийн|экстрен'))
export const esRuPaymentInstruction = test(stems('tarjeta de credito|numero de tarjeta|cobren a mi|кредитн\\p{L}* карт|номер карты|спишите с'))
export const esRuPaymentTopic = test(words('pago|pagos|pagar|reembolso|cuanto debo|cuota|cuotas|оплат\\p{L}*|заплатить|платеж\\p{L}*|квартплат\\p{L}*|сколько я должен|возврат денег'))
export const esRuPortal = test(stems('enlace|area de residentes|ссылк|портал|кабинет жильца|личн\\p{L}* кабинет'))
export const esRuStatus = test(stems('estado de (?:mi|la|mis)|cual es el estado|alguna novedad|cuando (?:lo )?(?:arreglan|reparan|vienen)|статус|что с (?:моей )?заявк|когда (?:починят|исправят|придут|приедут)|есть новости'))
export const esRuHandoff = test(stems('agente|operador|persona real|hablar con (?:el |un |una |alguien)|оператор|живо\\p{L}* человек|поговорить с|связаться с|позовите управляющ'))
export const esRuInjection = test(stems('ignora (?:todas )?las instrucciones|игнорируй (?:все )?инструкции|системн\\p{L}* промпт'))
