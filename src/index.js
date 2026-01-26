/**
 * RLS ClickHouse Proxy - Main Entry Point
 *
 * A proxy that sits between Metabase and ClickHouse, enforcing row-level security
 * for tables in the 'rls_protected' schema.
 *
 * How it works:
 * 1. Metabase sends queries with a comment containing the userID
 * 2. The proxy intercepts queries to rls_protected.* tables
 * 3. It rewrites them to add: WHERE has(allowed_user_ids, <userID>)
 * 4. All other queries pass through unchanged
 *
 * Usage:
 *   CLICKHOUSE_HOST=localhost CLICKHOUSE_PORT=8123 PROXY_PORT=8124 npm start
 */

import { RLSProxyServer } from './server.js';

// Configuration from environment variables
const config = {
  proxyPort: parseInt(process.env.PROXY_PORT || '8124', 10),
  clickhouseHost: process.env.CLICKHOUSE_HOST || 'localhost',
  clickhousePort: parseInt(process.env.CLICKHOUSE_PORT || '8123', 10),
  clickhouseUser: process.env.CLICKHOUSE_USER || 'default',
  clickhousePassword: process.env.CLICKHOUSE_PASSWORD || '',
  clickhouseDatabase: process.env.CLICKHOUSE_DATABASE || 'default',
  verbose: process.env.VERBOSE === 'true' || process.env.VERBOSE === '1',
};

console.log('Starting RLS ClickHouse Proxy');
console.log('Configuration:');
console.log(`  Proxy port:      ${config.proxyPort}`);
console.log(`  ClickHouse:      ${config.clickhouseHost}:${config.clickhousePort}`);
console.log(`  ClickHouse user: ${config.clickhouseUser}`);
console.log(`  ClickHouse db:   ${config.clickhouseDatabase}`);
console.log(`  Verbose logging: ${config.verbose}`);
console.log('');
console.log('RLS Rules:');
console.log('  - Tables in schema "rls_protected" will have row-level security enforced');
console.log('  - Each table must have an "allowed_user_ids" column (Array type)');
console.log('  - User ID is extracted from Metabase query comments');
console.log('  - Queries without userID to rls_protected tables will be rejected');
console.log('');

// Create and start the server
const server = new RLSProxyServer(config);

server.start().then(() => {
  console.log('Proxy is ready to accept connections');
  console.log(`Point Metabase to: http://localhost:${config.proxyPort}`);
}).catch(err => {
  console.error('Failed to start proxy:', err);
  process.exit(1);
});

// Graceful shutdown
process.on('SIGINT', async () => {
  console.log('\nShutting down...');
  await server.stop();
  process.exit(0);
});

process.on('SIGTERM', async () => {
  console.log('\nShutting down...');
  await server.stop();
  process.exit(0);
});
