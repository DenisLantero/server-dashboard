import { androidAutofill, androidClient } from "@/components/fleet/android";

// Serverspace has one shared login. Use a constant account label so a manager
// can match a saved password without adding a username to authentication.
export const accountLabel = "Serverspace";

type PasswordWindow = Window & {
  PasswordCredential?: new (data: {
    id: string;
    password: string;
  }) => Credential;
};

function commitAndroidLogin() {
  // Keep the autofill fields mounted until the WebView host commits them.
  // This signal and its acknowledgement carry no password or session data.
  return new Promise<void>((resolve) => {
    function done() {
      window.removeEventListener("message", received);
      window.clearTimeout(timeout);
      resolve();
    }
    function received(event: MessageEvent) {
      if (event.source === null && event.data === "serverspace:login-committed")
        done();
    }
    const timeout = window.setTimeout(done, 500);
    window.addEventListener("message", received);
    window.location.href = "serverspace:login-complete";
  });
}

export async function offerPasswordSave(password: string) {
  try {
    if (androidClient()) {
      if (androidAutofill()) await commitAndroidLogin();
      return;
    }
    const Password = (window as PasswordWindow).PasswordCredential;
    if (window.isSecureContext && Password && navigator.credentials?.store) {
      const credential = new Password({ id: accountLabel, password });
      // The provider may wait for a user decision. Never block the dashboard.
      void navigator.credentials.store(credential).catch(() => {});
    }
  } catch {
    // Saving is optional. The server has already accepted the login.
  }
}
