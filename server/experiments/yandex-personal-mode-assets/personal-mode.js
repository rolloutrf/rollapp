const signedOut = document.querySelector("#signed-out");
const editor = document.querySelector("#editor");
const status = document.querySelector("#status");
const resolveButton = document.querySelector("#resolve");
const fields = {
  name: document.querySelector("#name"),
  bio: document.querySelector("#bio"),
  markdown: document.querySelector("#markdown"),
};
let head = null;
let conflictHeads = [];
let documentState = null;

function setStatus(message, error = false) {
  status.textContent = message;
  status.dataset.error = String(error);
}

async function request(path, options) {
  const response = await fetch(path, {
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", ...(options?.headers || {}) },
    ...options,
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(body.error || "Запрос не выполнен");
    error.code = body.code;
    error.state = body.state;
    error.status = response.status;
    throw error;
  }
  return body;
}

function readForm() {
  return {
    profile: { ...documentState.profile, name: fields.name.value.trim(), bio: fields.bio.value },
    notes: { markdown: fields.markdown.value },
  };
}

function showDocument(document) {
  documentState = document;
  fields.name.value = document.profile.name;
  fields.bio.value = document.profile.bio;
  fields.markdown.value = document.notes.markdown;
}

function applyState(state) {
  if (state.conflict) {
    head = null;
    conflictHeads = state.heads;
    showDocument(state.versions[0].document);
    resolveButton.hidden = false;
    setStatus(`Обнаружены параллельные версии: ${state.heads.length}. Выберите содержимое вручную и объедините.`, true);
    return;
  }
  head = state.head;
  conflictHeads = [];
  resolveButton.hidden = true;
  showDocument(state.document);
  setStatus("Данные загружены непосредственно с Яндекс Диска.");
}

async function load() {
  try {
    const session = await request("/api/experiment/personal/session");
    document.querySelector("#account-name").textContent = session.user.name;
    document.querySelector("#account-email").textContent = session.user.email;
    signedOut.hidden = true;
    editor.hidden = false;
    applyState(await request("/api/experiment/personal"));
  } catch (error) {
    if (error.status === 401) {
      signedOut.hidden = false;
      editor.hidden = true;
      setStatus("Войдите через Яндекс, чтобы открыть personal-mode.");
    } else {
      setStatus(error.message, true);
    }
  }
}

editor.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (conflictHeads.length) return setStatus("Сначала объедините конфликтующие версии.", true);
  const save = document.querySelector("#save");
  save.disabled = true;
  try {
    applyState(await request("/api/experiment/personal", {
      method: "PUT",
      body: JSON.stringify({ expectedHead: head, document: readForm() }),
    }));
    setStatus("Новая версия записана и прочитана обратно с Диска.");
  } catch (error) {
    if (error.state) applyState(error.state);
    else setStatus(error.message, true);
  } finally {
    save.disabled = false;
  }
});

resolveButton.addEventListener("click", async () => {
  resolveButton.disabled = true;
  try {
    applyState(await request("/api/experiment/personal/resolve", {
      method: "POST",
      body: JSON.stringify({ expectedHeads: conflictHeads, document: readForm() }),
    }));
    setStatus("Конфликт объединён новой версией.");
  } catch (error) {
    if (error.state) applyState(error.state);
    else setStatus(error.message, true);
  } finally {
    resolveButton.disabled = false;
  }
});

document.querySelector("#logout").addEventListener("click", async () => {
  await request("/api/experiment/personal/logout", { method: "POST", body: "{}" });
  window.location.reload();
});

load();
