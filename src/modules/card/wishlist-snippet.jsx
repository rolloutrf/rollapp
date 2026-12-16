import { useState } from "react";
import { Gift } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";

export function WishlistSnippetImage({ src, fallbackSrc, alt, loading, icon = Gift, fallbackText = "", className, placeholderClassName }) {
  return <SnippetImage key={JSON.stringify([src, fallbackSrc])} src={src} fallbackSrc={fallbackSrc} alt={alt} loading={loading} icon={icon} fallbackText={fallbackText} className={className} placeholderClassName={placeholderClassName} />;
}

function SnippetImage({ src, fallbackSrc, alt, loading, icon: Icon, fallbackText, className, placeholderClassName }) {
  const [failedSources, setFailedSources] = useState([]);
  const imageUrl = [src, fallbackSrc].find((url) => url && !failedSources.includes(url));
  return imageUrl ? (
    <img
      key={imageUrl}
      className={className}
      src={imageUrl}
      alt={alt}
      loading={loading}
      draggable={false}
      referrerPolicy="strict-origin-when-cross-origin"
      onError={() => setFailedSources((current) => [...current, imageUrl])}
    />
  ) : (
    <span className={placeholderClassName || "wish-card__placeholder"} aria-hidden="true">
      {fallbackText ? <span className="wish-card__contact-avatar-text">{fallbackText}</span> : <Icon size={36} />}
    </span>
  );
}

function avatarText(value = "") {
  return value.trim().split(/\s+/u).filter(Boolean).slice(0, 2).map(part => [...part][0]).join("").toLocaleUpperCase("ru-RU") || "?";
}

export function WishlistSnippet({
  title,
  price,
  imageUrl,
  fallbackImageUrl,
  imageAlt = "",
  imageLoading,
  icon = Gift,
  video = false,
  openButton,
  mediaContent,
  mediaClassName,
  mediaBadge,
  mediaAction,
  menu,
  beforeMedia,
  address,
  details,
  contact,
  className,
  ...props
}) {
  return (
    <Card
      {...props}
      data-wishlist-snippet
      data-not-typeset
      className={cn(
        "wish-card gap-0 py-0 shadow-none ring-0",
        contact
          ? "wish-card--contact overflow-hidden rounded-3xl border bg-card p-3"
          : "overflow-visible rounded-none border-0 bg-transparent",
        contact?.kind === "telegram" && "wish-card--telegram-channel",
        contact?.kind === "course" && "wish-card--course-contact",
        video && "wish-card--video",
        className,
      )}
    >
      {openButton && <Button {...openButton} data-content-control type="button" variant="ghost" className={cn("wish-card__open absolute inset-0 z-[2] h-full w-full min-w-0 rounded-[inherit] border-0 bg-transparent p-0 hover:bg-transparent dark:hover:bg-transparent active:translate-y-0", openButton.className)} />}
      {beforeMedia}
      {contact ? <div
        className="wish-card__contact"
        data-contact-card
        data-telegram-channel-card={contact.kind === "telegram" ? "" : undefined}
        data-course-contact-card={contact.kind === "course" ? "" : undefined}
      >
        <div className="wish-card__contact-top">
          <span className="wish-card__contact-avatar">
            {mediaContent ?? <WishlistSnippetImage
              src={imageUrl}
              fallbackSrc={fallbackImageUrl}
              alt=""
              loading={imageLoading}
              icon={icon}
              fallbackText={contact.kind === "telegram" ? avatarText(title) : ""}
              className="wish-card__contact-avatar-image"
              placeholderClassName="wish-card__contact-avatar-placeholder"
            />}
          </span>
          <div className="wish-card__contact-actions">
            {menu}
          </div>
        </div>
        <div className="wish-card__contact-body">
          {mediaBadge && <div className="wish-card__contact-status">{mediaBadge}</div>}
          <h3 className="wish-card__contact-title" title={title}>{title}</h3>
          <p className="wish-card__contact-description">{contact.description || contact.emptyDescription}</p>
          {details && <div className="wish-card__details">{details}</div>}
        </div>
        <footer className="wish-card__contact-footer">
          {contact.url ? <Button
            data-content-control=""
            nativeButton={false}
            role="link"
            variant="outline"
            render={<a href={contact.url} target="_blank" rel="noopener noreferrer" />}
            className="wish-card__contact-link h-auto min-h-12 w-full rounded-full whitespace-normal px-2"
            onClick={(event) => event.stopPropagation()}
          >
            {contact.actionLabel}
          </Button> : <Button data-content-control="" variant="outline" className="wish-card__contact-link h-auto min-h-12 w-full rounded-full whitespace-normal px-2" disabled>
            {contact.missingActionLabel}
          </Button>}
        </footer>
      </div> : <>
      <div className={cn("wish-card__image", mediaClassName)}>
        {mediaContent ?? <WishlistSnippetImage
          src={imageUrl}
          fallbackSrc={fallbackImageUrl}
          alt={imageAlt}
          loading={imageLoading}
          icon={icon}
        />}
        {mediaBadge && <div className="wish-card__media-badge">{mediaBadge}</div>}
        {mediaAction && <div className="wish-card__media-action">{mediaAction}</div>}
      </div>
      <div className="wish-card__body">
        <div className="wish-card__top">
          {price != null && price !== "" && <span>{price}</span>}
          {menu}
        </div>
        <h3 className="wish-card__title" title={title}>{title}</h3>
        {address && <p className="wish-card__place-address">{address}</p>}
        {details && <div className="wish-card__details">{details}</div>}
      </div>
      </>}
    </Card>
  );
}
