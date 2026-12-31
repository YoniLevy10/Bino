import type { AppLocale } from './locales'

const ROWS: Record<AppLocale, [string, string]> = {
  he: ['שם מלא,טלפון,דירה,קוד בניין', 'ישראל ישראלי'],
  en: ['Full name,Phone,Unit,Building code', 'John Smith'],
  fr: ['Nom complet,Téléphone,Logement,Code immeuble', 'Jean Dupont'],
  es: ['Nombre completo,Teléfono,Vivienda,Código edificio', 'Juan Pérez'],
  ru: ['Полное имя,Телефон,Квартира,Код здания', 'Иван Иванов'],
}

export function residentsImportTemplate(locale: AppLocale, country: string): string {
  const [header, name] = ROWS[locale]
  return `${header}\n${name},${country === 'US' ? '+12125550123' : '0501234567'},12,BMK1\n`
}
