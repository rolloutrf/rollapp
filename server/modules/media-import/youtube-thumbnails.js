import { youtubeThumbnailPath, youtubeThumbnailUrl } from "../../../shared/modules/media-import/video-links.js";
import { registerPublicPreviewImage } from "./public-preview-image.js";

export function registerYouTubeThumbnailRoutes(app, { fetchImage } = {}) {
  registerPublicPreviewImage(app, "/api/media/youtube-thumbnail/:key", {
    sourceFor: (id) => youtubeThumbnailPath(id) ? youtubeThumbnailUrl(id) : "",
    fetchImage,
  });
}
