import React from "react";
import { createRoot } from "react-dom/client";
import { SessionProvider } from "../../src/modules/auth/session.jsx";
import { ProfilePortrait } from "../../src/modules/profile/profile-portrait.jsx";
import "../../src/styles.css";
import "../../src/index.css";

function Demo() {
  const [id, setId] = React.useState("two");
  return <SessionProvider>
    <ProfilePortrait user={{ id: "one", name: "Даниил П." }} />
    <ProfilePortrait user={{ id, name: "Второй профиль", avatarUrl: "/favicon.png" }} />
    <button onClick={() => setId(id === "two" ? "three" : "two")}>Сменить</button>
  </SessionProvider>;
}
createRoot(document.getElementById("root")).render(<Demo />);
