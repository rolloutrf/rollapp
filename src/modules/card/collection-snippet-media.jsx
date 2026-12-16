import { PhotoImage } from "@/components/photo-image";
import { Badge } from "@/components/ui/badge";

export function CollectionSnippetGraphic({ src, sources, icon: Icon }) {
  const placeholder = <span className="collection-snippet__placeholder" aria-hidden="true">{Icon && <Icon />}</span>;
  return <PhotoImage src={src} sources={sources} className="min-h-0 min-w-0" referrerPolicy="no-referrer"
    fallback={placeholder} loadingFallback={placeholder} />;
}

// Keep long status labels inside narrow media without hiding their first letters.
export function CollectionSnippetBadge({ variant, icon: Icon, children }) {
  return <Badge variant={variant} className="collection-snippet__badge h-auto whitespace-normal" title={typeof children === "string" ? children : undefined}>
    {Icon && <Icon className="shrink-0" data-icon="inline-start" aria-hidden="true" />}
    <span className="min-w-0 wrap-anywhere">{children}</span>
  </Badge>;
}
