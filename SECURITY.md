# Security

This server handles reproductive-health data, so security reports are taken seriously.

## Reporting

Please report vulnerabilities privately through
[GitHub security advisories](https://github.com/BOBER3r/flo-export-mcp/security/advisories/new),
not in public issues. **Never include real health data** in a report; describe the file
structure or attach a synthetic example.

## Design guarantees

- stdio transport only; no listening sockets and no outbound network requests
- the export path is set by the user's configuration, never by a tool argument
- read-only access to that one file (or the folder holding it), resolved with `realpath`
- files larger than 200 MB are refused
- tool inputs are validated with strict schemas; outputs are validated against declared schemas
- no health data is written to logs; stdout carries MCP messages only
- runtime dependencies are pinned to exact versions

Anything that breaks one of these is a security bug.
