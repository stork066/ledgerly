function required(name: keyof ImportMetaEnv): string {
  const value = import.meta.env[name];
  if (!value) throw new Error(`Missing ${name}. Copy apps/web/.env.example to .env.local.`);
  return value;
}

// Public identifiers only. Nothing in a browser bundle can be secret.
export const config = {
  tenantId: required('VITE_ENTRA_TENANT_ID'),
  spaClientId: required('VITE_ENTRA_SPA_CLIENT_ID'),
  apiScope: required('VITE_ENTRA_API_SCOPE'),
  apiBaseUrl: required('VITE_API_BASE_URL').replace(/\/$/, ''),
};
