const LOCAL = /^(?:(?:\+|00)?92|0)(3\d{9})$/;

/**
 * The key of a WhatsApp conversation. Meta sends numbers as digits with the country and no +. Pakistani ones keep the
 * 03XXXXXXXXX that conversations were always saved with; any other country is +, then the digits.
 */
export function whatsappPhone(value: string): string | null {
  const text = value.replace(/[\s\-().]/g, '');
  const local = LOCAL.exec(text)?.[1];
  if (local) return `0${local}`;
  const abroad = text.replace(/^(?:\+|00)/, '');
  return /^[1-9]\d{7,14}$/.test(abroad) && !abroad.startsWith('92') ? `+${abroad}` : null;
}

/** The number as customers are saved: +923001234567. */
export function customerPhone(value: string): string | null {
  const key = whatsappPhone(value);
  return key?.startsWith('0') ? `+92${key.slice(1)}` : key;
}

/** What Graph API takes: the digits with the country, no +. */
export const graphPhone = (value: string): string | null => customerPhone(value)?.slice(1) ?? null;
