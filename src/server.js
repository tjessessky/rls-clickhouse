/**
 * HTTP Server - Mimics ClickHouse HTTP Interface
 * Sits between Metabase and ClickHouse, enforcing RLS
 */

import { createServer } from 'http';
import { URL } from 'url';
import { ClickHouseClient } from './client.js';
import { rewriteQuery, hasRlsProtectedTables, extractMetabaseUserId } from './rewriter.js';

export class RLSProxyServer {
  constructor(config) {
    this.proxyPort = config.proxyPort || 8124;
    this.clickhouse = new ClickHouseClient({
      host: config.clickhouseHost || 'localhost',
      port: config.clickhousePort || 8123,
      user: config.clickhouseUser || 'default',
      password: config.clickhousePassword || '',
      database: config.clickhouseDatabase || 'default',
    });
    this.verbose = config.verbose || false;
    this.server = null;
  }

  log(...args) {
    if (this.verbose) {
      console.log(new Date().toISOString(), ...args);
    }
  }

  /**
   * Handle incoming HTTP requests
   */
  async handleRequest(req, res) {
    const startTime = Date.now();

    try {
      // Parse URL
      const url = new URL(req.url, `http://localhost:${this.proxyPort}`);
      const path = url.pathname;

      this.log(`→ ${req.method} ${req.url}`);
      this.log(`  Headers: ${JSON.stringify(req.headers)}`);

      // Handle ping endpoint (health check)
      if (path === '/ping') {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('Ok.\n');
        return;
      }

      // Handle root path with no query (ClickHouse returns "Ok.")
      if (path === '/' && !url.searchParams.has('query') && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('Ok.\n');
        return;
      }

      // Get query from either URL params or body
      let query = url.searchParams.get('query') || '';
      let body = '';

      if (req.method === 'POST') {
        body = await this.readBody(req);

        // If query is in URL, body might contain data for INSERT
        // If no query in URL, body is the query
        if (!query) {
          query = body;
          body = '';
        }
      }

      // If still no query, pass through to ClickHouse
      if (!query) {
        const result = await this.clickhouse.forward(
          req.method,
          req.url,
          req.headers,
          body || null
        );
        this.sendResponse(res, result);
        return;
      }

      // Log the query
      this.log(`  Query: ${query.substring(0, 300)}`);

      // Process the query
      const { rewrittenQuery, userId, wasRewritten } = this.processQuery(query);

      if (wasRewritten) {
        this.log(`  User ID: ${userId}`);
        this.log(`  Rewritten: ${rewrittenQuery.substring(0, 100)}...`);
      }

      // Build params for ClickHouse (excluding auth params - proxy handles auth)
      const params = {};
      const authParams = ['query', 'user', 'password', 'database'];
      for (const [key, value] of url.searchParams.entries()) {
        if (!authParams.includes(key)) {
          params[key] = value;
        }
      }

      // Forward to ClickHouse
      const result = await this.clickhouse.query(rewrittenQuery, {
        params,
        headers: this.filterHeaders(req.headers),
      });

      this.sendResponse(res, result);

      const duration = Date.now() - startTime;
      this.log(`← ${result.status} (${duration}ms)`);
      this.log(`  Response headers: ${JSON.stringify(result.headers)}`);
      this.log(`  Response body (${result.body?.length} bytes): ${Buffer.isBuffer(result.body) ? result.body.toString('utf8', 0, 100) : result.body?.substring(0, 100)}`);

    } catch (error) {
      console.error('Proxy error:', error.message);
      console.error('Query was:', query?.substring(0, 500));

      // Check if it's an RLS error (no user ID)
      if (error.message.includes('no Metabase userID')) {
        res.writeHead(403, { 'Content-Type': 'text/plain' });
        res.end(`Access denied: ${error.message}\n`);
        return;
      }

      res.writeHead(500, { 'Content-Type': 'text/plain' });
      res.end(`Proxy error: ${error.message}\n`);
    }
  }

  /**
   * Process a query - rewrite if needed
   */
  processQuery(query) {
    try {
      const result = rewriteQuery(query);
      return {
        rewrittenQuery: result.query,
        userId: result.userId,
        wasRewritten: result.wasRewritten,
      };
    } catch (error) {
      // Re-throw RLS errors
      if (error.message.includes('rls_protected')) {
        throw error;
      }
      // For other errors, log and pass through
      console.error('Query processing error:', error);
      return {
        rewrittenQuery: query,
        userId: extractMetabaseUserId(query),
        wasRewritten: false,
      };
    }
  }

  /**
   * Read request body as string
   */
  readBody(req) {
    return new Promise((resolve, reject) => {
      let body = '';
      req.on('data', chunk => {
        body += chunk.toString();
      });
      req.on('end', () => resolve(body));
      req.on('error', reject);
    });
  }

  /**
   * Filter headers to remove hop-by-hop and auth headers
   */
  filterHeaders(headers) {
    const filtered = { ...headers };
    delete filtered['host'];
    delete filtered['connection'];
    delete filtered['transfer-encoding'];
    delete filtered['content-length'];
    // Remove auth headers - proxy handles auth
    delete filtered['authorization'];
    delete filtered['x-clickhouse-user'];
    delete filtered['x-clickhouse-key'];
    delete filtered['x-clickhouse-database']; // proxy handles database
    return filtered;
  }

  /**
   * Send response to client
   */
  sendResponse(res, result) {
    const headers = { ...result.headers };
    // Add content-length since we have the full body
    if (result.body && !headers['content-length']) {
      headers['content-length'] = Buffer.isBuffer(result.body)
        ? result.body.length
        : Buffer.byteLength(result.body);
    }
    res.writeHead(result.status, headers);
    res.end(result.body);
  }

  /**
   * Start the proxy server
   */
  start() {
    return new Promise((resolve, reject) => {
      this.server = createServer((req, res) => {
        this.handleRequest(req, res).catch(err => {
          console.error('Unhandled error:', err);
          if (!res.headersSent) {
            res.writeHead(500, { 'Content-Type': 'text/plain' });
            res.end('Internal server error\n');
          }
        });
      });

      this.server.on('error', reject);

      this.server.listen(this.proxyPort, () => {
        console.log(`RLS ClickHouse Proxy listening on port ${this.proxyPort}`);
        resolve();
      });
    });
  }

  /**
   * Stop the proxy server
   */
  stop() {
    return new Promise((resolve) => {
      if (this.server) {
        this.server.close(resolve);
      } else {
        resolve();
      }
    });
  }
}

export default RLSProxyServer;
