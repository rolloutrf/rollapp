import { Card } from "@/components/ui/card";
import { wishCardImageSources } from "../wishlist/wish-preview.jsx";
import { WishlistSnippetImage } from "./wishlist-snippet.jsx";

export function WishDetailPhoto({ item, alt, children }) {
  return <Card data-slot="wish-media" className="mx-auto aspect-[4/3] w-full max-w-(--layout-compact-width) relative overflow-hidden bg-muted p-0">
    <WishlistSnippetImage {...wishCardImageSources(item)} alt={alt} loading="eager" fetchPriority="high"
      className="absolute inset-0 size-full object-contain"
      placeholderClassName="grid size-full place-items-center text-muted-foreground [&>svg]:size-6" />
    {children}
  </Card>;
}
