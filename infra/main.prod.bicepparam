using './main.bicep'

// Production = the live demo environment.
param environmentName = 'prod'

// Keep one replica warm so the demo never hits a cold start.
param apiMinReplicas = 1

param githubRepository = 'stork066/agent-expense-project'

// Supplied by scripts/deploy.sh; never written to disk.
param pgAdminPassword = readEnvironmentVariable('PG_ADMIN_PASSWORD')
param apiImage = readEnvironmentVariable('API_IMAGE', '')
param deployerObjectId = readEnvironmentVariable('DEPLOYER_OBJECT_ID', '')
param bootstrapAdminEmail = readEnvironmentVariable('BOOTSTRAP_ADMIN_EMAIL', '')
