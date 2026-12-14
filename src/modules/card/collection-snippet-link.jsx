import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';

// Content links may wrap in a narrow card while retaining the Large control role.
export function CollectionSnippetLink({ href, label, children }) {
  return <a
    href={href}
    target="_blank"
    rel="noreferrer"
    aria-label={label}
    data-slot="button"
    data-content-control=""
    className={cn(buttonVariants({ variant: 'outline', size: 'default' }), 'wish-card__contact-link h-auto min-h-12 w-full rounded-(--contact-action-radius) whitespace-normal px-2')}
  >
    <span className="min-w-0 wrap-anywhere">{children}</span>
  </a>;
}
