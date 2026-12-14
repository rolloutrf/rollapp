import { cn } from "@/lib/utils";
import { CollectionSnippetGraphic } from "./collection-snippet-media.jsx";
import { WishlistSnippet } from "./wishlist-snippet.jsx";

// Education and health supply their own metadata and actions to the Wishlist item.
export function CollectionSnippet({ title, media, openButton, status, menu, contact, footerAction, children }) {
  return <WishlistSnippet
    className={cn("collection-snippet h-full", contact && "collection-snippet--contact")}
    title={title}
    mediaClassName="collection-snippet__media"
    mediaContent={<CollectionSnippetGraphic {...media} />}
    mediaBadge={status}
    contact={contact}
    footerAction={footerAction}
    openButton={openButton && {
      ...openButton,
      className: cn("collection-snippet__open touch-pan-y", openButton.className),
    }}
    menu={menu && <div className="wish-card__menu-trigger" data-slot="card-action">{menu}</div>}
    details={children}
  />;
}
