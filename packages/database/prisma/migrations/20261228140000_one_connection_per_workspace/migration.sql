-- Prisma cannot express this. The unique key on (connectorKey, userId) does not cover shared
-- connections, because PostgreSQL treats two empty user IDs as different.
CREATE UNIQUE INDEX "ConnectorConnection_workspace_key" ON "ConnectorConnection" ("connectorKey") WHERE "userId" IS NULL;
