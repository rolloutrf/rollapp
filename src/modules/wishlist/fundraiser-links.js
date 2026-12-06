import { sharePageUrl } from "../../applications/location.js";
import { publicListPath, publicSpacePath } from "../../../shared/modules/profile/profile-links.js";
import { isGeneralList } from "../categories/list-navigation.js";

export function fundraiserShareUrl(profile, list, group, shareToken = "") {
  if (!list || list.privacy === "private") return null;
  const token = shareToken || list.shareToken;
  const path = list.privacy === "link" || shareToken
    ? token && `/s/${encodeURIComponent(token)}`
    : isGeneralList(list) ? publicSpacePath(profile, group.space) : publicListPath(profile, list.id);
  return path ? sharePageUrl(`${path}?${new URLSearchParams({ fundraiser: group.id })}`) : null;
}
