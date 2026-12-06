function required(name: keyof ImportMetaEnv): string {
  const value = import.meta.env[name];
  if (!value) throw new Error(`Missing ${name}. Copy apps/web/.env.example to .env.local.`);
  return value;
}

// Nothing in a browser bundle can be secret; this is only the API's public address.
export const config = {
  apiBaseUrl: required('VITE_API_BASE_URL').replace(/\/$/, ''),
};
