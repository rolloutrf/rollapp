import { useSession } from "../auth/session.jsx";
import { usePresence } from "./presence.js";
import { Avatar } from "@/modules/profile/profile-avatar.jsx";

export function ProfilePortrait({ user }) {
  const session = useSession();
  const viewer = session?.user?.id;
  const own = viewer === user?.id;
  const remote = usePresence(!own && user?.id ? viewer : null, user?.id);
  const online = own ? session?.online : remote;
  return (
    <span className="profile-portrait">
      <Avatar user={user} size="xl" className="wishes-page__hero-avatar" />
      {online && <span className="profile-online" role="img" aria-label="В сети" title="В сети" />}
    </span>
  );
}
