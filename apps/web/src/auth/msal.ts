import {
  EventType,
  InteractionRequiredAuthError,
  PublicClientApplication,
  type AccountInfo,
} from '@azure/msal-browser';
import { config } from '@/config';

const redirectUri = `${window.location.origin}/redirect.html`;

export const msalInstance = new PublicClientApplication({
  auth: {
    clientId: config.spaClientId,
    // Single-tenant authority: only accounts in our Entra directory can sign in.
    authority: `https://login.microsoftonline.com/${config.tenantId}`,
    redirectUri,
    postLogoutRedirectUri: redirectUri,
  },
  // Tokens live in sessionStorage: gone when the tab closes, never shared across tabs.
  cache: { cacheLocation: 'sessionStorage' },
});

export const apiRequest = { scopes: [config.apiScope] };

export async function initializeAuth(): Promise<void> {
  await msalInstance.initialize();

  const [firstAccount] = msalInstance.getAllAccounts();
  if (!msalInstance.getActiveAccount() && firstAccount) {
    msalInstance.setActiveAccount(firstAccount);
  }
  msalInstance.addEventCallback((event) => {
    if (event.eventType === EventType.LOGIN_SUCCESS && event.payload) {
      msalInstance.setActiveAccount(event.payload as AccountInfo);
    }
  });
}

export function signIn(): Promise<void> {
  return msalInstance.loginRedirect(apiRequest);
}

export function signOut(): Promise<void> {
  return msalInstance.logoutRedirect({ account: msalInstance.getActiveAccount() });
}

// Returns an access token for the Ledgerly API, renewing it silently when possible.
export async function getApiAccessToken(): Promise<string> {
  const account = msalInstance.getActiveAccount();
  if (!account) throw new Error('Not signed in');

  try {
    const result = await msalInstance.acquireTokenSilent({ ...apiRequest, account });
    return result.accessToken;
  } catch (error) {
    if (error instanceof InteractionRequiredAuthError) {
      // Session expired or needs MFA: send the user back through the Microsoft sign-in page.
      await msalInstance.acquireTokenRedirect({ ...apiRequest, account });
    }
    throw error;
  }
}
