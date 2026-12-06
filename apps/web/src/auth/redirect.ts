import { broadcastResponseToMainFrame } from '@azure/msal-browser/redirect-bridge';

// MSAL v5 redirect bridge: Entra sends the sign-in response to /redirect.html, which hands it to
// the app and navigates back to the page that started the sign-in.
broadcastResponseToMainFrame().catch((error: unknown) => {
  console.error('Sign-in redirect failed', error);
});
