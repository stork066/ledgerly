using './main.bicep'

// Optional second environment. Not deployed by default: local development uses docker-compose.
param environmentName = 'dev'

param entraTenantId = 'd107cd79-4f86-48eb-9fc8-0af74a5474c6'
param entraApiClientId = '00000000-0000-0000-0000-000000000000'
param entraSpaClientId = '00000000-0000-0000-0000-000000000000'

// Scale to zero when idle; a cold start is fine outside the demo.
param apiMinReplicas = 0
param additionalWebOrigins = ['http://localhost:5173']

// The free Document Intelligence tier allows one account per subscription, and prod has it.
param documentIntelligenceSku = 'S0'

param pgAdminPassword = readEnvironmentVariable('PG_ADMIN_PASSWORD')
param apiImage = readEnvironmentVariable('API_IMAGE', '')
param deployerObjectId = readEnvironmentVariable('DEPLOYER_OBJECT_ID', '')
