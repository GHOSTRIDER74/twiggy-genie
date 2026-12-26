// Sign-in comes before the app. Nothing behind it loads until a session exists
// and the food questions are answered.
import { linkAllergies, profileFields, readProfile } from "./profile-form.js";

let googleScript;
function loadGoogle() {
  googleScript ??= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.onload = resolve;
    script.onerror = () => {
      googleScript = undefined;
      reject(Error("Google sign-in is unavailable."));
    };
    document.head.append(script);
  });
  return googleScript;
}

export function createGate({ api, options, h, invited }) {
  const root = document.getElementById("gate"),
    panel = document.getElementById("gatePanel");
  let done;

  function show(title, intro, body) {
    panel.innerHTML =
      '<h1 tabindex="-1">' +
      title +
      "</h1><p>" +
      intro +
      "</p>" +
      body +
      '<p class="gate-error" role="alert"></p>';
    root.scrollTop = 0;
    panel.querySelector("h1").focus({ preventScroll: true });
  }
  const fail = (e) => {
    const error = panel.querySelector(".gate-error");
    error.textContent = e.message;
    error.scrollIntoView({ block: "nearest" });
  };
  function onSubmit(handler) {
    const form = panel.querySelector("form");
    form.onsubmit = async (e) => {
      e.preventDefault();
      const button = form.querySelector("[type=submit]");
      panel.querySelector(".gate-error").textContent = "";
      button.disabled = true;
      try {
        await handler(form);
      } catch (err) {
        fail(err);
      } finally {
        button.disabled = false;
      }
    };
    return form;
  }
  const on = (id, fn) => (document.getElementById(id).onclick = fn);
  const finish = (session) => {
    if (session.setup) return setup("google");
    panel.replaceChildren();
    done(session);
  };

  async function google(node) {
    try {
      const [, { nonce, clientId }] = await Promise.all([
        loadGoogle(),
        api("auth/google/challenge", {}),
      ]);
      if (!node.isConnected) return;
      window.google.accounts.id.initialize({
        client_id: clientId,
        nonce,
        auto_select: false,
        callback: async ({ credential }) => {
          try {
            if (node.isConnected)
              finish(await api("auth/google", { credential }));
          } catch (e) {
            fail(e);
          }
        },
      });
      window.google.accounts.id.renderButton(node, {
        type: "standard",
        size: "large",
        theme: "outline",
        text: "continue_with",
        shape: "pill",
      });
    } catch (e) {
      node.textContent = e.message;
    }
  }

  function entry(signup, email = "", problem) {
    show(
      signup ? "Create your account" : "Welcome to Twiggy",
      invited
        ? "You’ve been invited to a group order. " +
            (signup ? "Create an account" : "Sign in") +
            " to join it."
        : signup
          ? "Next, Genie asks where you are and what you eat."
          : "Sign in to order with Genie.",
      (options.google ? '<div class="google-slot"></div>' : "") +
        '<form><label>Email<input name="email" type="email" required autocomplete="email" value="' +
        h(email) +
        '"></label><div class="password"><label>Password<input type="password" name="password" minlength="10" maxlength="128" required ' +
        (signup ? 'placeholder="10 or more characters" ' : "") +
        'autocomplete="' +
        (signup ? "new" : "current") +
        '-password"></label><button type="button" id="showPassword" aria-label="Show password">Show</button></div><button type="submit" class="primary">' +
        (signup ? "Continue" : "Sign in") +
        "</button></form>" +
        '<p class="gate-switch">' +
        (signup ? "Already have an account?" : "New here?") +
        ' <button type="button" id="gateSwitch">' +
        (signup ? "Sign in" : "Create an account") +
        "</button></p>" +
        '<div class="gate-guest"><button type="button" id="gateGuest">Continue as guest</button><p>No email needed. A guest session lasts up to 24 hours on this browser.</p></div>',
    );
    if (problem) fail(problem);
    const slot = panel.querySelector(".google-slot");
    if (slot) google(slot);
    on("gateSwitch", () =>
      entry(!signup, panel.querySelector("[name=email]").value),
    );
    on("gateGuest", () => setup("guest"));
    const secret = panel.querySelector("[name=password]");
    on("showPassword", (e) => {
      const shown = secret.type === "text";
      secret.type = shown ? "password" : "text";
      e.currentTarget.textContent = shown ? "Show" : "Hide";
      e.currentTarget.ariaLabel = shown ? "Show password" : "Hide password";
    });
    onSubmit(async (form) => {
      const { email, password } = Object.fromEntries(new FormData(form));
      if (signup) setup("signup", { email, password });
      else finish(await api("auth/login", { email, password }));
    });
  }

  function setup(kind, credentials) {
    show(
      "What should Genie know?",
      "Genie never suggests a dish that lists your allergens or breaks your diet. You can change these later.",
      '<form class="gate-setup">' +
        profileFields(options, undefined, h, kind === "guest") +
        '<button type="submit" class="primary">Start ordering</button><button type="button" id="gateBack">Back</button></form>',
    );
    linkAllergies(
      onSubmit(async (form) => {
        const profile = readProfile(form);
        if (kind === "guest") return finish(await api("auth/guest", profile));
        if (kind === "google") {
          await api("profile", profile, "PUT");
          return finish({ active: true, signed: true });
        }
        try {
          finish(await api("auth/signup", { ...credentials, profile }));
        } catch (e) {
          if (e.code !== "EXISTS") throw e;
          entry(false, credentials.email, e);
        }
      }),
    );
    on("gateBack", async () => {
      if (kind === "google") await api("logout", {}).catch(() => {});
      entry(kind === "signup", credentials?.email);
    });
  }

  // Resolves with the session once the visitor may enter.
  return {
    open(session) {
      return new Promise((resolve) => {
        done = resolve;
        if (session.active) finish(session);
        else entry(false);
      });
    },
  };
}
