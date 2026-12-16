import { PhotoImage } from "@/components/photo-image";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { cn } from "@/lib/utils";

export function PhotoAvatar({ src, fallback, fallbackClassName, imageClassName, loading, ...props }) {
  const placeholder = <AvatarFallback className={fallbackClassName}>{fallback}</AvatarFallback>;
  return <Avatar {...props}>
    <PhotoImage src={src} loading={loading} data-slot="avatar-image"
      className={cn("absolute inset-0 aspect-square size-full rounded-full object-cover", imageClassName)}
      fallback={placeholder} loadingFallback={placeholder} />
  </Avatar>;
}
