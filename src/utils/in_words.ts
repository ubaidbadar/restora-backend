import { creditWords } from '@shared/market';
import { getMarket } from '../middlewares/tenant_context';

/** A message in the restaurant's words: "khata" is "tab" outside Pakistan. */
const inWords = (text: string) => creditWords(text, getMarket());

export default inWords;
