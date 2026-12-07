using './main.bicep'

// Optional second environment. Not deployed by default: local development uses docker-compose.
param environmentName = 'dev'

// Scale to zero when idle; a cold start is fine outside the demo.
param apiMinReplicas = 0
param additionalWebOrigins = ['http://localhost:5173']

// The free Document Intelligence tier allows one account per subscription, and prod has it.
param documentIntelligenceSku = 'S0'

param pgAdminPassword = readEnvironmentVariable('PG_ADMIN_PASSWORD')
param n8nEncryptionKey = readEnvironmentVariable('N8N_ENCRYPTION_KEY')
param aiWebhookSecret = readEnvironmentVariable('AI_WEBHOOK_SECRET')
param apiImage = readEnvironmentVariable('API_IMAGE', '')
param deployerObjectId = readEnvironmentVariable('DEPLOYER_OBJECT_ID', '')
param bootstrapAdminEmail = readEnvironmentVariable('BOOTSTRAP_ADMIN_EMAIL', '')
