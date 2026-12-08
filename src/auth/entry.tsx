
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "./auth.css";

type User = {
  id: string;
  name: string;
  email: string;
};

// Authentication API
async function api(path: string, body?: object) {
  const response = await fetch("/api/auth/" + path, {
    credentials: "same-origin",

    ...(body
      ? {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify(body),
        }
      : {}),
  });

  let data;

  try {
    data = await response.json();
  } catch {
    throw new Error(
      `API unavailable (HTTP ${response.status}). Check backend deployment.`
    );
  }

  if (!response.ok) {
    throw new Error(data.message || "Request failed");
  }

  return data;
}

// Login and registration page
function Login({
  onLogin,
}: {
  onLogin: (user: User) => void;
}) {
  const [register, setRegister] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  return (
    <main className="sta-page">
      <section className="sta-brand">
        <div className="sta-logo">
          ScopeTwin <b>AI</b>
        </div>

        <div className="sta-orb" aria-hidden="true">
          <i />
          <i />
          <i />
        </div>

        <h1>Clarity before you build.</h1>

        <p>
          One request. Multiple possibilities.
          One clear scope.
        </p>
      </section>

      <section className="sta-panel">
        <form
          onSubmit={async (event) => {
            event.preventDefault();

            if (busy) return;

            setBusy(true);
            setMsg("");

            try {
              const data = await api(
                register ? "register" : "login",
                register
                  ? {
                      name: name.trim(),
                      email: email.trim(),
                      password,
                    }
                  : {
                      email: email.trim(),
                      password,
                    }
              );

              if (register) {
                setRegister(false);
                setPassword("");
                setMsg(
                  "Account created successfully. Please sign in."
                );
              } else {
                if (!data.user?.id) {
                  throw new Error(
                    "Invalid authentication response."
                  );
                }

                onLogin(data.user);
              }
            } catch (error) {
              setMsg(
                error instanceof Error
                  ? error.message
                  : "Connection failed"
              );
            } finally {
              setBusy(false);
            }
          }}
        >
          <small>PRIVATE WORKSPACE</small>

          <h2>
            {register
              ? "Create your account"
              : "Welcome back"}
          </h2>

          <p>
            {register
              ? "Start clarifying your projects."
              : "Sign in to continue."}
          </p>

          {register && (
            <label>
              Full name

              <input
                type="text"
                required
                minLength={2}
                maxLength={100}
                autoComplete="name"
                value={name}
                onChange={(event) =>
                  setName(event.target.value)
                }
              />
            </label>
          )}

          <label>
            Email

            <input
              type="email"
              required
              maxLength={254}
              autoComplete="email"
              value={email}
              onChange={(event) =>
                setEmail(event.target.value)
              }
            />
          </label>

          <label>
            Password

            <input
              type={show ? "text" : "password"}
              required
              minLength={8}
              maxLength={256}
              autoComplete={
                register
                  ? "new-password"
                  : "current-password"
              }
              value={password}
              onChange={(event) =>
                setPassword(event.target.value)
              }
            />
          </label>

          <button
            className="sta-link"
            type="button"
            onClick={() => setShow((value) => !value)}
          >
            {show ? "Hide" : "Show"} password
          </button>

          {msg && (
            <p
              role="status"
              className="sta-message"
            >
              {msg}
            </p>
          )}

          <button
            type="submit"
            className="sta-primary"
            disabled={busy}
          >
            {busy
              ? "Please wait…"
              : register
                ? "Create account"
                : "Sign in"}
          </button>

          <button
            type="button"
            disabled={busy}
            className="sta-link"
            onClick={() => {
              setRegister((value) => !value);
              setMsg("");
              setPassword("");
            }}
          >
            {register
              ? "Already registered? Sign in"
              : "New here? Create account"}
          </button>

          <p className="sta-note">
            Secure account system. Email ownership
            is not verified.
          </p>
        </form>
      </section>
    </main>
  );
}

// Initialize React authentication root
const rootElement = document.getElementById("root");

if (!rootElement) {
  throw new Error("Root element missing");
}

const root = createRoot(rootElement);

// Prevent repeated workspace initialization
let workspaceLaunching = false;

// Clear previous user's temporary workspace data
function clearWorkspace() {
  try {
    for (const storage of [
      sessionStorage,
      localStorage,
    ]) {
      for (
        let index = storage.length - 1;
        index >= 0;
        index--
      ) {
        const key = storage.key(index);

        if (key && /scopetwin/i.test(key)) {
          storage.removeItem(key);
        }
      }
    }
  } catch (error) {
    console.warn(
      "Unable to clear workspace storage:",
      error
    );
  }
}

// Launch the authenticated workspace
function launch(user: User) {
  if (workspaceLaunching) return;

  if (!user?.id) {
    console.error("Invalid authenticated user");
    return;
  }

  workspaceLaunching = true;

  const userId = String(user.id);
  const identity = sessionStorage.getItem("sta-user");

  if (identity !== userId) {
    clearWorkspace();
  }

  sessionStorage.setItem("sta-user", userId);

  // Wait for the current React update to finish
  queueMicrotask(() => {
    try {
      root.unmount();

      void import("../main")
        .then(() => {
          console.log(
            "ScopeTwin workspace module loaded successfully"
          );
        })
        .catch(showWorkspaceError);
    } catch (error) {
      showWorkspaceError(error);
    }
  });
}

// Workspace error diagnostics
function showWorkspaceError(error: unknown) {
  workspaceLaunching = false;

  console.error(
    "ScopeTwin workspace error:",
    error
  );

  const container = document.getElementById("root");

  if (!container) return;

  const message =
    error instanceof Error
      ? error.message
      : String(error);

  const panel = document.createElement("div");

  panel.style.cssText = `
    min-height: 100vh;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 18px;
    padding: 30px;
    background: #07141c;
    color: #edf6f5;
    font-family: Arial, sans-serif;
    text-align: center;
  `;

  const heading = document.createElement("h2");
  heading.textContent = "Workspace failed to load";

  const description = document.createElement("p");

  description.textContent = import.meta.env.DEV
    ? message
    : "Unable to initialize the workspace. Please retry.";

  description.style.cssText = `
    color: #fb7185;
    max-width: 700px;
    overflow-wrap: anywhere;
  `;

  const retry = document.createElement("button");
  retry.textContent = "Reload workspace";

  retry.style.cssText = `
    padding: 12px 24px;
    background: #53e5bc;
    color: #07141c;
    border: none;
    border-radius: 9px;
    cursor: pointer;
    font-weight: 600;
  `;

  retry.onclick = () => {
    window.location.reload();
  };

  panel.append(heading, description, retry);

  container.replaceChildren(panel);
}

// Check existing authentication session
function Gate() {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let active = true;

    api("me")
      .then((data) => {
        if (!active) return;

        if (!data.user?.id) {
          throw new Error("Invalid session response");
        }

        launch(data.user);
      })
      .catch(() => {
        if (!active) return;

        clearWorkspace();

        sessionStorage.removeItem("sta-user");

        setReady(true);
      });

    return () => {
      active = false;
    };
  }, []);

  return ready ? (
    <Login onLogin={launch} />
  ) : (
    <div className="sta-loading">
      Checking your session…
    </div>
  );
}

root.render(<Gate />);
