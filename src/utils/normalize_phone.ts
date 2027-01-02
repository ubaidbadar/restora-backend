import { toPhone } from '@shared/phone';
import { getMarket } from '../middlewares/tenant_context';

/** A number as it is saved (+923001234567), read the way people write it in the restaurant's country; null when it is not one. */
export default function normalizePhone(input: string): string | null {
  return toPhone(input, getMarket());
}

/** What to say when it is not one. */
export const phoneHint = () => {
  const { country, samplePhone } = getMarket();
  return `Enter a ${country === 'PK' ? 'mobile' : 'phone'} number like ${samplePhone}`;
};
