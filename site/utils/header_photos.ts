import type TableMenu from '../types/table_menu';
import type Dish from '../types/dish';

const priceOf = (dish: Dish) => Math.min(...dish.sizes.map((size) => size.price));

/**
 * The dish photos across the top of a table's menu: up to three, each from its own section. The section's dearest dish
 * is taken, and the dearest sections first, so the steak is shown rather than the soft drink or the bread. Only dishes a
 * guest can order now; none when the menu has no photos.
 */
export default function headerPhotos({ categories, items }: Pick<TableMenu, 'categories' | 'items'>) {
  const pictured = items.filter((dish) => dish.photo && dish.onSale && !dish.soldOut && dish.sizes.length > 0).sort((a, b) => priceOf(b) - priceOf(a));
  return categories
    .flatMap(({ _id }) => pictured.find((dish) => dish.categoryId === _id) ?? [])
    .sort((a, b) => priceOf(b) - priceOf(a))
    .slice(0, 3);
}
