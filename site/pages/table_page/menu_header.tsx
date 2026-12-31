import Photo from '../../components/photo';
import type TableMenu from '../../types/table_menu';
import headerPhotos from '../../utils/header_photos';

/**
 * The top of the guest's menu: a strip of the restaurant's own dish photos, then its logo, name, branch and the table.
 * Without photos it starts at the logo, and without a logo at the name. Long names take another line, never cut.
 */
export default function MenuHeader({ menu }: { menu: TableMenu }) {
  const { restaurant, branch, table } = menu;
  const photos = headerPhotos(menu);
  const strip = photos.length > 0;

  return (
    <header className="bg-paper text-center">
      <div className="mx-auto max-w-xl">
        {strip && (
          <div className="flex h-[calc(7.375rem+env(safe-area-inset-top))] gap-0.5 sm:h-44">
            {photos.map((dish) => (
              <Photo key={dish._id} src={dish.photo!} sizes={dish.photoSizes} shownAt={photos.length > 1 ? '(min-width: 640px) 288px, 50vw' : '(min-width: 640px) 576px, 100vw'} priority className="h-full min-w-0 flex-1" />
            ))}
          </div>
        )}
        <div className={`flex flex-col items-center px-4 pb-4 ${strip ? 'pt-3' : 'pt-[max(1.25rem,env(safe-area-inset-top))]'}`}>
          {restaurant.logo && (
            <img src={restaurant.logo} alt="" className={`relative mb-2 size-18 rounded-[20px] bg-paper aspect-square object-cover object-center p-1 ${strip ? '-mt-[2.875rem]' : ''}`} />
          )}
          <h1 className="display max-w-full text-[1.75rem] text-balance wrap-break-word">
            <bdi>{restaurant.name}</bdi>
          </h1>
          <p className="mt-2 flex max-w-full flex-wrap items-center justify-center gap-x-2 gap-y-1 text-[0.95rem] text-ink-3">
            <bdi className="min-w-0 wrap-break-word">{branch.name}</bdi>
            <span className="min-w-0 rounded-slip bg-haldi px-1.5 py-0.5 font-semibold wrap-break-word text-ink">Table {table.name}</span>
          </p>
        </div>
      </div>
    </header>
  );
}
