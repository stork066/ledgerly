using './main.bicep'

// Production = the live demo environment.
param environmentName = 'prod'

// Entra identifiers printed by scripts/entra-setup.sh. Public identifiers, not secrets.
// PLACEHOLDERS until the app registrations exist: the API rejects every token while these are zeros.
param entraTenantId = 'd107cd79-4f86-48eb-9fc8-0af74a5474c6'
param entraApiClientId = '00000000-0000-0000-0000-000000000000'
param entraSpaClientId = '00000000-0000-0000-0000-000000000000'

// Keep one replica warm so the demo never hits a cold start.
param apiMinReplicas = 1

param githubRepository = 'stork066/agent-expense-project'

// Supplied by scripts/deploy.sh; never written to disk.
param pgAdminPassword = readEnvironmentVariable('PG_ADMIN_PASSWORD')
param apiImage = readEnvironmentVariable('API_IMAGE', '')
param deployerObjectId = readEnvironmentVariable('DEPLOYER_OBJECT_ID', '')
