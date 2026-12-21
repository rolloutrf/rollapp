// Only the contact route in avatarPath signals a verified cached photo.
// The graph lookup route can contact Facebook and stays user-initiated.
export function filteredPhoto(node) {
  if (node.photoUrl || !node.contactId || node.avatarPath !== `/api/contacts/${encodeURIComponent(node.contactId)}/avatar`) return node;
  return { ...node, photoUrl: node.avatarPath };
}

export function graphPhotoLoader(redraw, limit = 8) {
  const images = new Map();
  const pending = [];
  let running = 0;
  function pump() {
    while (running < limit && pending.length) {
      const [url, image] = pending.shift();
      running++;
      image.onload = image.onerror = () => {
        image.onload = image.onerror = null;
        running--;
        pump();
        redraw();
      };
      image.src = url;
    }
  }
  return {
    get(url) {
      if (!images.has(url)) {
        const image = new Image();
        image.referrerPolicy = "no-referrer";
        image.crossOrigin = "anonymous";
        images.set(url, image);
        pending.push([url, image]);
        pump();
      }
      return images.get(url);
    },
    dispose() {
      pending.length = 0;
      for (const image of images.values()) {
        image.onload = image.onerror = null;
        if (!image.complete) image.removeAttribute("src");
      }
      images.clear();
    },
  };
}
