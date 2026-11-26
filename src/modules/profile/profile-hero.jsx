import { avatarInitials } from "./profile-avatar.jsx";
import { StoryAvatar } from "@/modules/profile/story-avatar.jsx";
import { useLocation, useMatch } from "react-router-dom";
import { Eye } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button as ShadcnButton } from "@/components/ui/button";
import { useSphereSharing } from "../access/sphere-sharing.jsx";
import { APP_HOME } from "../shell/home-path.jsx";
import { useProfileEditor } from "./profile-editor.jsx";
import { ProfilePortrait } from "./profile-portrait.jsx";
import { AppFriendsLink } from "../social/friends-link.jsx";

export function PersistentProfileHero({ user, wishlistChrome = false, storefront = false, sectionNavigation }) {
  const { openProfileEditor } = useProfileEditor();
  const location = useLocation();
  const wishlistPage = useMatch(APP_HOME);
  const access = useSphereSharing();
  const profile = !wishlistChrome && access.active && access.owner
    ? access.owner
    : user;
  const editable = !access.active || access.isOwner;
  return (
    <section
      className={`wishes-page__hero persistent-profile-hero${storefront ? " storefront-profile-hero" : ""}`}
      data-persistent-profile
      data-storefront-profile={storefront ? "" : undefined}
      aria-labelledby="persistent-profile-name"
    >
      <div className="wishes-page__identity wishes-page__identity--readonly">
        <div className="sphere-share-avatars">
          {/^\/app\/friends(?:\/|$)/.test(location.pathname) ? <StoryAvatar user={profile} own={editable} onEditProfile={openProfileEditor}>
            <ProfilePortrait user={profile} />
          </StoryAvatar> : editable ? <ShadcnButton type="button" variant="ghost" className="persistent-profile-hero__avatar-button h-auto min-h-0 rounded-full p-0 active:translate-y-0" aria-label={`Редактировать профиль ${profile.name} · ${avatarInitials(profile)}`} title="Редактировать профиль" onClick={openProfileEditor}>
            <ProfilePortrait user={profile} />
          </ShadcnButton> : <ProfilePortrait user={profile} />}
        </div>
        <div className="wishes-page__hero-copy">
          <h1 className="profile-display-name" id="persistent-profile-name">{profile.name}</h1>
          {(wishlistChrome || wishlistPage) && editable && <AppFriendsLink memberNumber={profile.memberNumber} />}
          {sectionNavigation}
        </div>
        {access.readOnly && <Badge variant="secondary" className="sphere-share-readonly-badge"><Eye aria-hidden="true" />Только чтение</Badge>}
      </div>
    </section>
  );
}
