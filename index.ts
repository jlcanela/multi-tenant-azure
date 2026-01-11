import * as pulumi from "@pulumi/pulumi";
import * as resources from "@pulumi/azure-native/resources";
import * as web from "@pulumi/azure-native/web";
import * as managedidentity from "@pulumi/azure-native/managedidentity";
import * as cosmosdb from "@pulumi/azure-native/cosmosdb";
import * as random from "@pulumi/random"; // NEW

// -----------------------------------------------------------------------------
// Config
// -----------------------------------------------------------------------------

const cfg = new pulumi.Config();
const location = cfg.get("location") || "francecentral";

// -----------------------------------------------------------------------------
// Resource group
// -----------------------------------------------------------------------------

const rg = new resources.ResourceGroup("rg", {
  location,
});

// // -----------------------------------------------------------------------------
// // Cosmos DB account + SQL DB + 2 containers
// // -----------------------------------------------------------------------------

const cosmosAccount = new cosmosdb.DatabaseAccount("cosmos-account", {
  resourceGroupName: rg.name,
  location,
  databaseAccountOfferType: "Standard",
  enableFreeTier: true, 
  locations: [
    {
      locationName: location,
      failoverPriority: 0,
    },
  ],
  kind: "GlobalDocumentDB",
  consistencyPolicy: {
    defaultConsistencyLevel: "Session",
  },
});

const sqlDb = new cosmosdb.SqlResourceSqlDatabase("db", {
  accountName: cosmosAccount.name,
  resourceGroupName: rg.name,
  resource: {
    id: "db"
  },
  options: {
    // throughput: 400,
    autoscaleSettings: {
        maxThroughput: 1000
    }
  }
});

const containerA = new cosmosdb.SqlResourceSqlContainer("containerA", {
  accountName: cosmosAccount.name,
  resourceGroupName: rg.name,
  databaseName: sqlDb.name,
  resource: {
    id: "containerA",
    partitionKey: {
      paths: ["/ProjectId"],
      kind: "Hash",
    },
  },
});

const containerB = new cosmosdb.SqlResourceSqlContainer("containerB", {
  accountName: cosmosAccount.name,
  resourceGroupName: rg.name,
  databaseName: sqlDb.name,
  resource: {
    id: "containerB",
    partitionKey: {
      paths: ["/ProjectId"],
      kind: "Hash",
    },
  },
});

// -----------------------------------------------------------------------------
// User-assigned managed identities
// -----------------------------------------------------------------------------

const defaultIdentity = new managedidentity.UserAssignedIdentity("defaultIdentity", {
  resourceGroupName: rg.name,
  location,
});

const tenantAIdentity = new managedidentity.UserAssignedIdentity("tenantAIdentity", {
  resourceGroupName: rg.name,
  location,
});

const tenantBIdentity = new managedidentity.UserAssignedIdentity("tenantBIdentity", {
  resourceGroupName: rg.name,
  location,
});

// -----------------------------------------------------------------------------
// Cosmos DB data-plane roles
// -----------------------------------------------------------------------------

const containerAScope = pulumi.interpolate`${cosmosAccount.id}/dbs/${sqlDb.name}/colls/${containerA.name}`;
const containerBScope = pulumi.interpolate`${cosmosAccount.id}/dbs/${sqlDb.name}/colls/${containerB.name}`;

const roleA = new cosmosdb.SqlResourceSqlRoleDefinition("roleA", {
  accountName: cosmosAccount.name,
  resourceGroupName: rg.name,
  roleName: "roleA",
  type: "CustomRole",
  assignableScopes: [containerAScope],
  permissions: [
    {
      dataActions: [
        "Microsoft.DocumentDB/databaseAccounts/readMetadata",
        "Microsoft.DocumentDB/databaseAccounts/sqlDatabases/containers/items/*",
      ],
      notDataActions: [],
    },
  ],
});

const roleB = new cosmosdb.SqlResourceSqlRoleDefinition("roleB", {
  accountName: cosmosAccount.name,
  resourceGroupName: rg.name,
  roleName: "roleB",
  type: "CustomRole",
  assignableScopes: [containerBScope],
  permissions: [
    {
      dataActions: [
        "Microsoft.DocumentDB/databaseAccounts/readMetadata",
        "Microsoft.DocumentDB/databaseAccounts/sqlDatabases/containers/items/*",
      ],
      notDataActions: [],
    },
  ],
});

const defaultRole = new cosmosdb.SqlResourceSqlRoleDefinition("defaultRole", {
  accountName: cosmosAccount.name,
  resourceGroupName: rg.name,
  roleName: "defaultRole",
  type: "CustomRole",
  assignableScopes: [cosmosAccount.id],
  permissions: [
    {
      dataActions: [
         "Microsoft.DocumentDB/databaseAccounts/readMetadata"
      ],
      notDataActions: [],
    },
  ],
});

function roleDefinitionId(def: cosmosdb.SqlResourceSqlRoleDefinition) {
  return pulumi.interpolate`${cosmosAccount.id}/sqlRoleDefinitions/${def.name}`;
}

// random GUIDs for roleAssignmentId. [web:35]
const defaultRoleAssignmentId = new random.RandomUuid("defaultRoleAssignId");
const roleAAssignmentId = new random.RandomUuid("roleAAssignId");
const roleBAssignmentId = new random.RandomUuid("roleBAssignId");

const defaultRoleAssignment = new cosmosdb.SqlResourceSqlRoleAssignment("defaultRoleAssignment", {
  accountName: cosmosAccount.name,
  resourceGroupName: rg.name,
  principalId: defaultIdentity.principalId,
  roleAssignmentId: defaultRoleAssignmentId.result,
  roleDefinitionId: roleDefinitionId(defaultRole),
  scope: cosmosAccount.id,
});

const roleAAssignment = new cosmosdb.SqlResourceSqlRoleAssignment("roleAAssignment", {
  accountName: cosmosAccount.name,
  resourceGroupName: rg.name,
  principalId: tenantAIdentity.principalId,
  roleAssignmentId: roleAAssignmentId.result,
  roleDefinitionId: roleDefinitionId(roleA),
  scope: containerAScope,
});

const roleBAssignment = new cosmosdb.SqlResourceSqlRoleAssignment("roleBAssignment", {
  accountName: cosmosAccount.name,
  resourceGroupName: rg.name,
  principalId: tenantBIdentity.principalId,
  roleAssignmentId: roleBAssignmentId.result,
  roleDefinitionId: roleDefinitionId(roleB),
  scope: containerBScope,
});

// -----------------------------------------------------------------------------
// App Service plan + Web App
// -----------------------------------------------------------------------------

const appServicePlan = new web.AppServicePlan("appServicePlan", {
  resourceGroupName: rg.name,
  location,
  sku: {
    name: cfg.get("appSku") || "F1",
    tier: "Free",
  },
});


//   // Correct type: map of id -> {}
// const userAssignedIdentitiesDict: pulumi.Output<{ [key: string]: {} | undefined }> =
//   pulumi
//     .all([defaultIdentity.id, tenantAIdentity.id, tenantBIdentity.id])
//     .apply(([defId, aId, bId]) => ({
//       [defId as string]: {},
//       [aId as string]: {},
//       [bId as string]: {},
//     }));

const webApp = new web.WebApp("webapp", {
  resourceGroupName: rg.name,
  location,
  serverFarmId: appServicePlan.id,
  kind: "app",
  identity: {
    type: "UserAssigned",
    userAssignedIdentities: [defaultIdentity.id, tenantAIdentity.id, tenantBIdentity.id],
  },
  siteConfig: {
    appSettings: [
      {
        name: "WEBSITE_RUN_FROM_PACKAGE",
        value: "1",
      },
      {
        name: "COSMOS_ENDPOINT",
        value: cosmosAccount.documentEndpoint,
      },
      {
        name: "AZURE_CLIENT_ID",
        value: defaultIdentity.clientId,
      },
      {
        name: "TENANT_A_CLIENT_ID",
        value: tenantAIdentity.clientId,
      },
      {
        name: "TENANT_B_CLIENT_ID",
        value: tenantBIdentity.clientId,
      },
    ],
  },
});

// -----------------------------------------------------------------------------
// Outputs
// -----------------------------------------------------------------------------

export const resourceGroupName = rg.name;
export const webAppName = webApp.name;
export const cosmosEndpoint = cosmosAccount.documentEndpoint;
export const tenantAClientId = tenantAIdentity.clientId;
export const tenantBClientId = tenantBIdentity.clientId;
export const defaultIdentityClientId = defaultIdentity.clientId;
