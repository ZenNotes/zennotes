/** The currencies a number column can show, and the one to start with. */
import type { DatabaseDoc } from '@shared/databases'
import { columnFormat } from '@shared/database-format'

const EURO = 'AT BE CY DE EE ES FI FR GR HR IE IT LT LU LV MT NL PT SI SK'
const BY_REGION: Record<string, string> = {
  AE: 'AED', AR: 'ARS', AU: 'AUD', BG: 'EUR', BR: 'BRL', CA: 'CAD', CH: 'CHF', CL: 'CLP', CN: 'CNY', CO: 'COP',
  CZ: 'CZK', DK: 'DKK', EG: 'EGP', GB: 'GBP', HK: 'HKD', HU: 'HUF', ID: 'IDR', IL: 'ILS', IN: 'INR', JO: 'JOD',
  JP: 'JPY', KE: 'KES', KR: 'KRW', KW: 'KWD', LB: 'LBP', MA: 'MAD', MX: 'MXN', MY: 'MYR', NG: 'NGN', NO: 'NOK',
  NZ: 'NZD', PE: 'PEN', PH: 'PHP', PK: 'PKR', PL: 'PLN', QA: 'QAR', RO: 'RON', RU: 'RUB', SA: 'SAR', SE: 'SEK',
  SG: 'SGD', TH: 'THB', TR: 'TRY', TW: 'TWD', UA: 'UAH', US: 'USD', VN: 'VND', ZA: 'ZAR',
  ...Object.fromEntries(EURO.split(' ').map((region) => [region, 'EUR']))
}

/** The currency this database already uses, else the reader's own, else USD. */
export function defaultCurrency(doc: DatabaseDoc, locale = globalThis.navigator?.language): string {
  for (const field of doc.fields) {
    const used = columnFormat(field).currency
    if (used) return used
  }
  try {
    const region = locale ? new Intl.Locale(locale).maximize().region : undefined
    return (region && BY_REGION[region]) || 'USD'
  } catch {
    return 'USD'
  }
}

export interface CurrencyChoice {
  code: string
  name: string
}

/** Every currency the platform can write, by name, in the reader's language. */
export function currencyChoices(): CurrencyChoice[] {
  const codes = Intl.supportedValuesOf?.('currency') ?? [...new Set(Object.values(BY_REGION))]
  const names = new Intl.DisplayNames(undefined, { type: 'currency', fallback: 'code' })
  return codes
    .map((code) => ({ code, name: names.of(code) ?? code }))
    .sort((a, b) => a.name.localeCompare(b.name))
}
