import { formatMoney } from '@shared/money';
import { getMarket } from '../middlewares/tenant_context';

/** An amount in the restaurant's currency: "Rs 1,250", "$12.50". */
const money = (amount: number) => formatMoney(amount, getMarket());

export default money;
