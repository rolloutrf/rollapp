const validId = /^[a-zA-Z0-9_-]{1,100}$/;

function participant(person) {
  if (
    typeof person?.id !== "string" ||
    !validId.test(person.id) ||
    typeof person.name !== "string" ||
    typeof person.username !== "string" ||
    typeof person.avatarUrl !== "string"
  )
    throw new Error("Некорректные данные участника");
  const { id, name, username, avatarUrl } = person;
  return { id, name, username, avatarUrl };
}

// Only publish a complete list. A tab may lose its session or change owners
// between pages, even when the client has not received a focus event yet.
export async function loadRealityPeople(get, signal, onOwner = () => {}) {
  let viewer = null;
  let after = null;
  const friends = new Map();
  const cursors = new Set();
  do {
    signal.throwIfAborted();
    const page =
      after === null
        ? await get("/reality", { signal })
        : await get(`/reality?after=${encodeURIComponent(after)}`, { signal, accountId: viewer.id });
    signal.throwIfAborted();
    if (!Array.isArray(page?.friends)) throw new Error("Некорректный список друзей");
    if (page.viewer === null && viewer === null && page.friends.length === 0 && page.next === null) {
      return { viewer: null, friends: [] };
    }
    const owner = participant(page.viewer);
    if (viewer === null) {
      viewer = owner;
      onOwner(viewer.id);
    } else if (owner.id !== viewer.id) {
      throw new Error("Аккаунт изменился");
    }
    for (const item of page.friends) {
      const friend = participant(item);
      if (friend.id !== viewer.id) friends.set(friend.id, friend);
    }
    after = page.next;
    if (after !== null) {
      if (!after || after !== page.friends.at(-1)?.id || after === viewer.id || cursors.has(after)) {
        throw new Error("Некорректное продолжение списка друзей");
      }
      cursors.add(after);
    }
  } while (after !== null);
  return { viewer, friends: [...friends.values()] };
}
