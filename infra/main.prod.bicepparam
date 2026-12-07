using './main.bicep'

// Production = the live demo environment.
param environmentName = 'prod'

// Keep one replica warm so the demo never hits a cold start.
param apiMinReplicas = 1

// GitHub's OIDC subject carries the numeric owner and repository IDs, so a renamed or recreated
// repository cannot impersonate this one. IDs: `gh api repos/stork066/agent-expense-project`.
param githubRepository = 'stork066@274629700/agent-expense-project@1486136470'

// Supplied by scripts/deploy.sh; never written to disk.
param pgAdminPassword = readEnvironmentVariable('PG_ADMIN_PASSWORD')
param n8nEncryptionKey = readEnvironmentVariable('N8N_ENCRYPTION_KEY')
param aiWebhookSecret = readEnvironmentVariable('AI_WEBHOOK_SECRET')
param apiImage = readEnvironmentVariable('API_IMAGE', '')
param deployerObjectId = readEnvironmentVariable('DEPLOYER_OBJECT_ID', '')
param bootstrapAdminEmail = readEnvironmentVariable('BOOTSTRAP_ADMIN_EMAIL', '')
