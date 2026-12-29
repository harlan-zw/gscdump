export const initCommandMeta = {
  name: 'init',
  description: 'Set up gscdump authentication',
}

export const dumpCommandMeta = {
  name: 'dump',
  description: 'Export a Hosted Site record or the Local Store to a directory',
}

export const queryCommandMeta = {
  name: 'query',
  description: 'Run a search analytics query (Store or hosted record; --live calls Google)',
}

export const sqlCommandMeta = {
  name: 'sql',
  description: 'Run read-only DuckDB SQL over the hosted record or the local Store',
}

export const sitesCommandMeta = {
  name: 'sites',
  description: 'List GSC sites; manage properties (add/delete) and verify ownership',
}

export const fleetCommandMeta = {
  name: 'fleet',
  description: 'Summarize search analytics and period deltas across all Sites in your Fleet',
}

export const openCommandMeta = {
  name: 'open',
  description: 'Read stored Search Console, indexing, sitemap, Bing, and SQL table data for up to 20 targets as compact text',
}

export const sitemapsCommandMeta = {
  name: 'sitemaps',
  description: 'Manage sitemaps',
}

export const syncCommandMeta = {
  name: 'sync',
  description: 'Sync GSC data, sitemaps, and URL Inspection results to the local Store',
}

export const storeCommandMeta = {
  name: 'store',
  description: 'Manage the local DuckDB/Parquet store',
}

export const inspectCommandMeta = {
  name: 'inspect',
  description: 'Read Google URL Inspection results and save them to the Store',
}

export const indexingCommandMeta = {
  name: 'indexing',
  description: 'Notify Google about URL changes (Indexing API); read and refresh hosted URL Inspection results',
}

export const entitiesCommandMeta = {
  name: 'entities',
  description: 'Read saved URL inspections and save Google Indexing API metadata',
}

export const analyzeCommandMeta = {
  name: 'analyze',
  description: 'Run an Analyzer over Search Console rows',
}

export const reportCommandMeta = {
  name: 'report',
  description: 'Run a Report over Search Console data to find traffic changes, opportunities, and risks',
}

export const authCommandMeta = {
  status: {
    name: 'status',
    description: 'Show current authentication status',
  },
  login: {
    name: 'login',
    description: 'Set up Local mode (service account or OAuth client) or Hosted mode (--mode hosted)',
  },
  logout: {
    name: 'logout',
    description: 'Clear stored OAuth tokens',
  },
  auth: {
    name: 'auth',
    description: 'Manage authentication',
  },
}

export const configCommandMeta = {
  name: 'config',
  description: 'Manage configuration',
}

export const profileCommandMeta = {
  name: 'profile',
  description: 'Manage gscdump profiles (per-account token + config dirs)',
}

export const doctorCommandMeta = {
  name: 'doctor',
  description: 'Run health checks (env, auth, scopes, time, dataDir, store, GSC reachability + ping, defaultSite)',
}

export const mcpCommandMeta = {
  name: 'mcp',
  description: 'Start the local MCP server (live Google tools plus run-sql over your synced local Store). Pass --allow-writes to change Sites, Sitemaps, and indexing',
}

export const skillCommandMeta = {
  name: 'skill',
  description: 'Install the packaged coding agent skill',
}

export const feedbackCommandMeta = {
  name: 'feedback',
  description: 'Report a CLI problem or improvement to gscdump.com (alias of papercut)',
}

export const papercutCommandMeta = {
  name: 'papercut',
  description: 'Report a CLI problem to gscdump.com (anonymous, sanitized)',
}
export const telemetryCommandMeta = { name: 'telemetry', description: 'Record an explicit agent task outcome' }
export const bingCommandMeta = { name: 'bing', description: 'Authenticate Bing, list sites, dump data, and read Indexing Evidence' }
export const apiCommandMeta = { name: 'api', description: 'List every operation of the hosted API, or call one by its ID' }
export const annotationsCommandMeta = { name: 'annotations', description: 'List, create, update, and delete hosted chart annotations' }
