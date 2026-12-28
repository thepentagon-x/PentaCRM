# 2. One workspace per installation

The brief describes one company's CRM and does not ask for several customers to share an installation.
The `Workspace` table therefore holds a single row of company settings, and records do not carry a workspace ID.

This keeps every query simpler and removes a class of data-leak bugs. To serve several companies, run one
installation each. Sharing a database would need a workspace column on every top-level table and in every
query, which is a deliberate project rather than a switch.
